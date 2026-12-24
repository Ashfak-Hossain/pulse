import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CodePurpose, OtpRequestAccepted, OtpVerifyResult } from '@pulse/contracts';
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
import { type RateLimit, RateLimiter } from './rate-limiter.js';
import {
  SessionService,
  SIGN_IN_STATUSES,
  type SessionTokens,
  userColumns,
} from './session.service.js';

// The email_otp CHECK allows attempts 0–5, so a code dies at exactly this many wrong tries
const MAX_WRONG_TRIES = 5;

const LIMITS = {
  requestPerEmail: { name: 'otp-request-email', max: 5, windowSec: 3600 },
  // Generous on purpose: a whole campus on Wi-Fi shares one public IP
  requestPerIp: { name: 'otp-request-ip', max: 60, windowSec: 3600 },
  verifyPerIp: { name: 'otp-verify-ip', max: 120, windowSec: 3600 },
  // Every verify counts, right or wrong, before the code is checked. A new code or another IP
  // buys no extra guesses. A guess is tried against up to 5 live codes (one per request), so
  // the worst case is 25 code-guesses an hour per address
  verifyPerEmail: { name: 'otp-verify-email', max: 5, windowSec: 3600 },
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
   * exception is a failed send (503, see sendCode).
   */
  async request(email: string, purpose: CodePurpose, ip: string): Promise<OtpRequestAccepted> {
    // Counted before the campus lookup: an unknown address spends the same limits, so a 429
    // never tells which addresses are real. IP first: a blocked IP must not keep spending the
    // per-email quota of every address it tries
    await this.limiter.hit(LIMITS.requestPerIp, hashIp(this.keys, ip));
    await this.limiter.hit(LIMITS.requestPerEmail, hashSubject(this.keys, 'email', email));

    const campus = await this.campuses.forEmail(email);
    if (campus) {
      const code = makeCode();
      await withCampus(this.db, campus.id, (tx) =>
        tx.insert(emailOtp).values({
          campusId: campus.id,
          email,
          purpose,
          codeHash: hashCode(this.keys, email, code),
          ipHash: hashIp(this.keys, ip),
          // The database clock, the one the expiry CHECK compares created_at against
          expiresAt: sql`now() + make_interval(secs => ${CODE_TTL_SEC})`,
        }),
      );
      // After the commit, so a code is never mailed for a row that was rolled back
      await this.sendCode(email, code, purpose);
    }
    return { expiresInSec: CODE_TTL_SEC };
  }

  // A 503 tells the user to try again, instead of leaving them to wait for an email that never
  // comes. It shows only that the domain belongs to a campus, which POST /campuses/lookup already
  // tells anyone
  private async sendCode(email: string, code: string, purpose: CodePurpose): Promise<void> {
    try {
      await this.mailer.send(email, code, purpose);
    } catch (error) {
      // The label, not the error: a mail server's reply can quote the address
      const { label } = smtpFailure(error);
      if (recipientRefused(error)) {
        // Still the usual 202: a 503 here would tell anyone which mailboxes exist
        this.logger.warn(`Emailed code refused by the mail server: ${label}`);
        return;
      }
      this.logger.error(`Emailed code not sent: ${label}`);
      // Only the email's hit: the IP keeps its own, so a mail outage is no free pass to hammer this
      await this.limiter.giveBack(LIMITS.requestPerEmail, hashSubject(this.keys, 'email', email));
      throw new ServiceUnavailableException('The code could not be sent; try again shortly');
    }
  }

  /** A right code signs in (and creates the user the first time). Every failure is one 400. */
  async verify(
    email: string,
    code: string,
    ip: string,
    userAgent: string | undefined,
  ): Promise<CodeSignIn> {
    await this.countTry(email, ip);
    const campus = await this.campuses.forEmail(email);
    const signedIn = campus
      ? await this.signInWithCode(campus.id, email, code, ip, userAgent)
      : undefined;
    if (!signedIn) throw wrongCode();
    return signedIn;
  }

  /** Counts one try at a code. Call it before useCode, whatever the code is for. */
  async countTry(email: string, ip: string): Promise<void> {
    await this.limiter.hit(LIMITS.verifyPerIp, hashIp(this.keys, ip));
    await this.limiter.hit(LIMITS.verifyPerEmail, hashSubject(this.keys, 'email', email));
  }

  /**
   * True for a right, live code of this purpose, which is then used up. Call countTry first. Commit the transaction
   * even when it is false: it holds the count of wrong tries.
   */
  async useCode(
    tx: Transaction,
    email: string,
    code: string,
    purpose: CodePurpose,
  ): Promise<boolean> {
    // Every live code, not just the newest: someone requesting codes for this address must not
    // kill the one the owner is typing. Locked, so two requests with one code queue here and the
    // second sees it already used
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
      .for('update');
    if (live.length === 0) return false;

    const expected = hashCode(this.keys, email, code);
    // Compares every row (no early exit), so the time taken never says which code matched
    const matched = live.map((row) => sameHash(row.codeHash, expected)).includes(true);
    // A right code uses up all live ones, so an older one can never be used after this
    await tx
      .update(emailOtp)
      .set(matched ? { consumedAt: sql`now()` } : { attempts: sql`${emailOtp.attempts} + 1` })
      .where(
        inArray(
          emailOtp.id,
          live.map((row) => row.id),
        ),
      );
    return matched;
  }

  /** The signed-in user (created on first sign-in) and a new session, or undefined for any failure. */
  private signInWithCode(
    campusId: string,
    email: string,
    code: string,
    ip: string,
    userAgent: string | undefined,
  ): Promise<CodeSignIn | undefined> {
    return withCampus(this.db, campusId, async (tx) => {
      if (!(await this.useCode(tx, email, code, 'sign_in'))) return undefined;
      const verified = await findOrCreateUser(tx, campusId, email);
      // A blocked account gets the same 400 as a wrong code, and no session
      if (!verified || !SIGN_IN_STATUSES.includes(verified.user.status)) return undefined;

      // Same transaction: a new user and their first session commit together, or neither does
      const ipHash = hashIp(this.keys, ip);
      const tokens = await this.sessions.start(tx, verified.user, ipHash, userAgent);
      return { body: verified, tokens };
    });
  }
}

/**
 * One message for unknown, expired, used, locked and wrong. The time taken can still differ (no
 * live code skips the hash), but that only hints at a recent request.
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
