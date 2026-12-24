import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type {
  CodePurpose,
  OtpRequestAccepted,
  OtpVerifyBody,
  OtpVerifyResult,
} from '@pulse/contracts';
import {
  and,
  appUser,
  emailOtp,
  eq,
  inArray,
  isNull,
  sql,
  withCampus,
  type Database,
  type Transaction,
} from '@pulse/db';
import { recipientRefused, smtpFailure } from '@pulse/mail';
import { CampusService } from '../campus/campus.service.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../db/db.module.js';
import { type Caller, knownBrowser } from './caller.js';
import {
  CODE_TTL_SEC,
  deriveOtpKeys,
  hashCode,
  hashIp,
  hashSubject,
  makeCode,
  type OtpKeys,
  sameHash,
} from './otp-code.js';
import { OTP_MAILER, type OtpMailer } from './otp-mailer.js';
import { type Hit, type RateLimit, RateLimiter } from './rate-limiter.js';
import {
  SessionService,
  SIGN_IN_STATUSES,
  type SessionTokens,
  userColumns,
} from './session.service.js';

// The email_otp CHECK allows attempts 0–5, so a code dies at exactly this many wrong tries
const MAX_WRONG_TRIES = 5;

const LIMITS = {
  // Generous on purpose: a whole campus on Wi-Fi shares one public IP
  requestPerIp: { name: 'otp-request-ip', max: 60, windowSec: 3600 },
  requestPerEmailAndIp: { name: 'otp-request-email-ip', max: 5, windowSec: 3600 },
  // Bounds the emails one address gets, and the guesses at its codes: 10 codes, 5 tries each. The
  // known browsers' 10 come on top
  requestPerEmail: { name: 'otp-request-email', max: 10, windowSec: 3600 },
  // A known browser (caller.ts) is counted by these two instead of the three above
  requestPerBrowser: { name: 'otp-request-browser', max: 5, windowSec: 3600 },
  requestPerKnownEmail: { name: 'otp-request-known-email', max: 10, windowSec: 3600 },
  verifyPerIp: { name: 'otp-verify-ip', max: 120, windowSec: 3600 },
} as const satisfies Record<string, RateLimit>;

/** What a right code gives: the response body and the new session's tokens (they become cookies). */
export type CodeSignIn = { body: OtpVerifyResult; tokens: SessionTokens };

/** Emailed codes: sends them, checks them, and signs in with one (until the web pages ask for a
 * password, ADR 0015). */
@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private readonly keys: OtpKeys;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    config: ConfigService<Env, true>,
    private readonly limiter: RateLimiter,
    private readonly sessions: SessionService,
    private readonly campuses: CampusService,
    @Inject(OTP_MAILER) private readonly mailer: OtpMailer,
  ) {
    this.keys = deriveOtpKeys(config.get('OTP_PEPPER', { infer: true }));
  }

  /**
   * Same 202 whether or not the address can sign in, so nobody can probe for accounts. The one
   * exception is a failed send (503, see sendFailed).
   */
  async request(email: string, purpose: CodePurpose, caller: Caller): Promise<OtpRequestAccepted> {
    const ipHash = hashIp(this.keys, caller.ip);
    const emailHash = hashSubject(this.keys, 'email', email);
    const browser = knownBrowser(this.keys, email, caller);
    // Counted before the campus lookup: an unknown address spends the same limits, so a 429
    // never tells which addresses are real
    const spent = await this.limiter.hitAll(
      [
        [LIMITS.requestPerIp, ipHash],
        [LIMITS.requestPerEmailAndIp, hashSubject(this.keys, 'email+ip', `${email} ${ipHash}`)],
        // Last: a caller over its own limit must not keep spending the owner's
        [LIMITS.requestPerEmail, emailHash],
      ],
      browser
        ? {
            own: [LIMITS.requestPerBrowser, browser],
            shared: [LIMITS.requestPerKnownEmail, emailHash],
          }
        : undefined,
    );

    // Random for every address: the ids the database makes would tell which ones have a row
    const requestId = randomUUID();
    const campus = await this.campuses.forEmail(email);
    if (campus) {
      const code = makeCode();
      const hasAccount = await withCampus(this.db, campus.id, async (tx) => {
        await tx.insert(emailOtp).values({
          id: requestId,
          campusId: campus.id,
          email,
          purpose,
          codeHash: hashCode(this.keys, email, code),
          ipHash,
          // The database clock, the one the expiry CHECK compares created_at against
          expiresAt: sql`now() + make_interval(secs => ${CODE_TTL_SEC})`,
        });
        return (await tx.$count(appUser, eq(appUser.email, email))) > 0;
      });
      // After the commit, so a code is never mailed for a row that was rolled back. Without an
      // account a reset still sends an email: a faster answer would tell a stranger there is none
      try {
        await (purpose === 'reset' && !hasAccount
          ? this.mailer.sendNoAccount(email)
          : this.mailer.send(email, code, purpose));
      } catch (error) {
        await this.sendFailed(error, spent);
      }
    }
    return { expiresInSec: CODE_TTL_SEC, requestId };
  }

  // A 503 tells the user to try again, instead of leaving them to wait for an email that never
  // comes. It shows only that the domain belongs to a campus, which POST /campuses/lookup already
  // tells anyone
  private async sendFailed(error: unknown, spent: Hit[]): Promise<void> {
    // The label, not the error: a mail server's reply can quote the address
    const { label } = smtpFailure(error);
    if (recipientRefused(error)) {
      // Still the usual 202: a 503 here would tell anyone which mailboxes exist
      this.logger.warn(`Emailed code refused by the mail server: ${label}`);
      return;
    }
    this.logger.error(`Emailed code not sent: ${label}`);
    // One hit stays spent (the IP's, or the one all known browsers share), so a mail outage is no
    // free pass to hammer this
    const kept: RateLimit[] = [LIMITS.requestPerIp, LIMITS.requestPerKnownEmail];
    await Promise.all(
      spent
        .filter(([limit]) => !kept.includes(limit))
        .map(([limit, subject]) => this.limiter.giveBack(limit, subject)),
    );
    throw new ServiceUnavailableException('The code could not be sent; try again shortly');
  }

  /** A right code signs in (and creates the user the first time). Every failure is one 400. */
  async verify(proof: OtpVerifyBody, caller: Caller): Promise<CodeSignIn> {
    await this.countTry(proof.email, caller);
    const campus = await this.campuses.forEmail(proof.email);
    const signedIn = campus ? await this.signInWithCode(campus.id, proof, caller) : undefined;
    if (!signedIn) throw wrongCode();
    return signedIn;
  }

  /**
   * Counts one try at a code. Call it before useCode, whatever the code is for. Not counted per
   * email: a stranger could spend that. A known browser is not counted at all: each code allows
   * five tries, and the codes it can ask for are limited.
   */
  async countTry(email: string, caller: Caller): Promise<void> {
    if (knownBrowser(this.keys, email, caller)) return;
    await this.limiter.hit(LIMITS.verifyPerIp, hashIp(this.keys, caller.ip));
  }

  /**
   * True for the right code of this request and purpose, which is then used up. Call countTry
   * first. Commit the transaction even when it is false: it holds the count of wrong tries.
   */
  async useCode(
    tx: Transaction,
    { email, requestId, code }: OtpVerifyBody,
    purpose: CodePurpose,
  ): Promise<boolean> {
    // Locks every live code, because a right one uses up the others too. Always in id order, or two
    // requests could deadlock. A second request with the same code waits here, then finds it used
    const live = await tx
      .select({ id: emailOtp.id, codeHash: emailOtp.codeHash })
      .from(emailOtp)
      .where(
        and(
          eq(emailOtp.email, email),
          eq(emailOtp.purpose, purpose),
          isNull(emailOtp.consumedAt),
          sql`${emailOtp.expiresAt} > now()`,
          sql`${emailOtp.attempts} < ${MAX_WRONG_TRIES}`,
        ),
      )
      .orderBy(emailOtp.id)
      .for('update');
    const requested = live.find((row) => row.id === requestId);
    if (!requested) return false;

    if (!sameHash(requested.codeHash, hashCode(this.keys, email, code))) {
      await tx
        .update(emailOtp)
        .set({ attempts: sql`${emailOtp.attempts} + 1` })
        .where(eq(emailOtp.id, requested.id));
      return false;
    }
    await tx
      .update(emailOtp)
      .set({ consumedAt: sql`now()` })
      .where(
        inArray(
          emailOtp.id,
          live.map((row) => row.id),
        ),
      );
    return true;
  }

  /** The signed-in user (created on first sign-in) and a new session, or undefined for any failure. */
  private signInWithCode(
    campusId: string,
    proof: OtpVerifyBody,
    caller: Caller,
  ): Promise<CodeSignIn | undefined> {
    return withCampus(this.db, campusId, async (tx) => {
      if (!(await this.useCode(tx, proof, 'sign_in'))) return undefined;
      const verified = await findOrCreateUser(tx, campusId, proof.email);
      // A blocked account gets the same 400 as a wrong code, and no session
      if (!verified || !SIGN_IN_STATUSES.includes(verified.user.status)) return undefined;

      // Same transaction: a new user and their first session commit together, or neither does
      const ipHash = hashIp(this.keys, caller.ip);
      const tokens = await this.sessions.start(tx, verified.user, ipHash, caller.userAgent);
      return { body: verified, tokens };
    });
  }
}

/**
 * One message for unknown, expired, used up and wrong. The time taken can still differ (an unknown
 * request skips the hash), but that only tells the browser what it already knows.
 */
export function wrongCode(): BadRequestException {
  return new BadRequestException('Invalid or expired code');
}

// Insert decides isNew: no "exists?" SELECT first, which would race with a second sign-in.
// No ON CONFLICT DO UPDATE: sign-in never changes an existing account
async function findOrCreateUser(
  tx: Transaction,
  campusId: string,
  email: string,
): Promise<OtpVerifyResult | undefined> {
  const [created] = await tx
    .insert(appUser)
    .values({ campusId, email })
    .onConflictDoNothing({ target: appUser.email })
    .returning(userColumns);
  if (created) return { user: created, isNew: true };

  // Under RLS this finds nothing when the address belongs to a user of another campus
  const [existing] = await tx
    .select(userColumns)
    .from(appUser)
    .where(eq(appUser.email, email))
    .limit(1);
  return existing ? { user: existing, isNew: false } : undefined;
}
