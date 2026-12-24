import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser, RegisterBody, SignInBody } from '@pulse/contracts';
import { and, appUser, eq, inArray, userPassword, withCampus, type Database } from '@pulse/db';
import { CampusService } from '../campus/campus.service.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../db/db.module.js';
import { deriveOtpKeys, hashIp, hashSubject, type OtpKeys } from './otp-code.js';
import { OtpService, wrongCode } from './otp.service.js';
import { checkPassword, hashPassword, isWeakPassword, needsNewHash } from './password.js';
import { type RateLimit, RateLimiter } from './rate-limiter.js';
import {
  SessionService,
  SIGN_IN_STATUSES,
  type SessionTokens,
  userColumns,
} from './session.service.js';

// A right password gives its sign-in hits back, so only wrong ones add up
const LIMITS = {
  // Someone mistyping, or guessing at one account
  signInPerEmailAndIp: { name: 'sign-in-email-ip', max: 10, windowSec: 900 },
  // Guessing at one account from many IPs. It ends by itself: a lock that stays would let anyone
  // keep a student out
  signInPerEmail: { name: 'sign-in-email', max: 100, windowSec: 3600 },
  // One password tried on many accounts. Generous on purpose: a campus on Wi-Fi shares one IP
  signInPerIp: { name: 'sign-in-ip', max: 300, windowSec: 3600 },
  // Bounds the strength checks one caller can ask for; the code itself has its own limits
  registerPerIp: { name: 'register-ip', max: 300, windowSec: 3600 },
} as const satisfies Record<string, RateLimit>;

/** The user for the response body, and the new session's tokens (they become cookies). */
export type SignedIn = { user: AuthUser; tokens: SessionTokens };

/**
 * Creates accounts with a password and signs in with it. Hashing takes about 20 ms, so it always
 * runs outside a transaction: a database connection must not wait for it.
 */
@Injectable()
export class PasswordService {
  private readonly keys: OtpKeys;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    config: ConfigService<Env, true>,
    private readonly limiter: RateLimiter,
    private readonly campuses: CampusService,
    private readonly codes: OtpService,
    private readonly sessions: SessionService,
  ) {
    // Only to hash IPs and emails, the same way OtpService does
    this.keys = deriveOtpKeys(config.get('OTP_PEPPER', { infer: true }));
  }

  /** The account exists only after the right code, so nobody can prepare one for your address. */
  async register(
    input: RegisterBody,
    ip: string,
    userAgent: string | undefined,
  ): Promise<SignedIn> {
    const { email, firstName, lastName } = input;
    const ipHash = hashIp(this.keys, ip);
    await this.limiter.hit(LIMITS.registerPerIp, ipHash);

    const campus = await this.campuses.forEmail(email);
    // Before the code is tried, so a better password can still use it
    const owner = { email, firstName, lastName, campusName: campus?.name ?? '' };
    if (isWeakPassword(input.password, owner)) {
      throw new BadRequestException({
        message: 'This password is too easy to guess',
        code: 'WEAK_PASSWORD',
      });
    }

    // Counted before an unknown address is refused, so it spends the same limits
    await this.codes.countTry(email, ip);
    if (!campus) throw wrongCode();
    const passwordHash = await hashPassword(input.password);

    // Answers are thrown after the commit: a wrong try must count, and a used code stay used
    const result = await withCampus(this.db, campus.id, async (tx) => {
      if (!(await this.codes.useCode(tx, email, input.code, 'register'))) return 'wrong-code';

      // The insert decides: a SELECT first would race with another sign-up for this address
      const [user] = await tx
        .insert(appUser)
        .values({ campusId: campus.id, email, firstName, lastName })
        .onConflictDoNothing({ target: appUser.email })
        .returning(userColumns);
      if (!user) return 'account-exists';

      await tx.insert(userPassword).values({ userId: user.id, campusId: campus.id, passwordHash });
      return { user, tokens: await this.sessions.start(tx, user, ipHash, userAgent) };
    });

    if (result === 'wrong-code') throw wrongCode();
    if (result === 'account-exists') {
      // Safe to say: the code has just proven that this person owns the address
      throw new ConflictException({
        message: 'This email already has an account',
        code: 'ACCOUNT_EXISTS',
      });
    }
    return result;
  }

  /** Every failure is one 400 after the same work, so nothing tells who has an account. */
  async signIn(input: SignInBody, ip: string, userAgent: string | undefined): Promise<SignedIn> {
    const { email, password } = input;
    const ipHash = hashIp(this.keys, ip);
    // IP first: a blocked IP must not keep spending the per-email limit, which would block the owner
    const hits: [RateLimit, string][] = [
      [LIMITS.signInPerIp, ipHash],
      [LIMITS.signInPerEmailAndIp, hashSubject(this.keys, 'email+ip', `${email} ${ipHash}`)],
      [LIMITS.signInPerEmail, hashSubject(this.keys, 'email', email)],
    ];
    for (const [limit, subject] of hits) await this.limiter.hit(limit, subject);

    const campus = await this.campuses.forEmail(email);
    const stored = campus && (await this.storedPassword(campus.id, email));
    const right = await checkPassword(password, stored?.hash);
    const signedIn =
      stored && right ? await this.openSession(stored, password, ipHash, userAgent) : undefined;
    if (!signedIn) {
      throw new BadRequestException({
        message: 'Wrong email or password',
        code: 'INVALID_CREDENTIALS',
      });
    }

    await Promise.all(hits.map(([limit, subject]) => this.limiter.giveBack(limit, subject)));
    return signedIn;
  }

  private async storedPassword(
    campusId: string,
    email: string,
  ): Promise<StoredPassword | undefined> {
    const [row] = await withCampus(this.db, campusId, (tx) =>
      tx
        .select({
          userId: userPassword.userId,
          campusId: userPassword.campusId,
          hash: userPassword.passwordHash,
        })
        .from(userPassword)
        .innerJoin(appUser, eq(appUser.id, userPassword.userId))
        .where(eq(appUser.email, email))
        .limit(1),
    );
    return row;
  }

  // Starts a session, and replaces a hash made with older settings. Undefined for a blocked account
  // or a password that is no longer right. The row is locked: a password change (it comes with
  // "Forgot password") waits, then finds this session and can end it
  private async openSession(
    stored: StoredPassword,
    password: string,
    ipHash: string,
    userAgent: string | undefined,
  ): Promise<SignedIn | undefined> {
    const newHash = needsNewHash(stored.hash) ? await hashPassword(password) : undefined;

    const result = await withCampus(this.db, stored.campusId, async (tx) => {
      const [row] = await tx
        .select({ user: userColumns, hash: userPassword.passwordHash })
        .from(userPassword)
        .innerJoin(appUser, eq(appUser.id, userPassword.userId))
        .where(
          and(
            eq(userPassword.userId, stored.userId),
            inArray(appUser.status, [...SIGN_IN_STATUSES]),
          ),
        )
        .for('update', { of: userPassword });
      if (!row) return undefined;
      if (row.hash !== stored.hash) return { changedTo: row.hash };

      if (newHash) {
        await tx
          .update(userPassword)
          .set({ passwordHash: newHash })
          .where(eq(userPassword.userId, stored.userId));
      }
      return { user: row.user, tokens: await this.sessions.start(tx, row.user, ipHash, userAgent) };
    });
    if (result?.changedTo === undefined) return result;

    // Changed since we read it. Another sign-in may only have renewed it, so check the new one
    if (!(await checkPassword(password, result.changedTo))) return undefined;
    return this.openSession({ ...stored, hash: result.changedTo }, password, ipHash, userAgent);
  }
}

type StoredPassword = { userId: string; campusId: string; hash: string };
