import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser, RegisterBody, SignInBody } from '@pulse/contracts';
import { and, appUser, eq, inArray, userPassword, withCampus, type Database } from '@pulse/db';
import { CampusService } from '../campus/campus.service.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../db/db.module.js';
import { deriveOtpKeys, hashSubject, type OtpKeys } from './otp-code.js';
import { OtpService, wrongCode } from './otp.service.js';
import { checkPassword, hashPassword, isWeakPassword, needsNewHash } from './password.js';
import { type RateLimit, RateLimiter } from './rate-limiter.js';
import {
  SessionService,
  SIGN_IN_STATUSES,
  type SessionTokens,
  userColumns,
} from './session.service.js';

// A right password gives its hits back, so only wrong ones add up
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
    this.keys = deriveOtpKeys(config.get('OTP_PEPPER', { infer: true }));
  }

  /** The account exists only after the right code, so nobody can prepare one for your address. */
  async register(
    input: RegisterBody,
    ip: string,
    userAgent: string | undefined,
  ): Promise<SignedIn> {
    const { email, firstName, lastName } = input;
    const ipHash = hashSubject(this.keys, 'ip', ip);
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
    const ipHash = hashSubject(this.keys, 'ip', ip);
    // In this order, a blocked IP stops spending the limit that counts for the owner too
    const hits: [RateLimit, string][] = [
      [LIMITS.signInPerIp, ipHash],
      [LIMITS.signInPerEmailAndIp, hashSubject(this.keys, 'email+ip', `${email} ${ip}`)],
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

  // Undefined for a blocked account, or when the password was changed while we checked the old one.
  // The row is locked: a password change waits, then finds this session and can end it
  private async openSession(
    stored: StoredPassword,
    password: string,
    ipHash: string,
    userAgent: string | undefined,
  ): Promise<SignedIn | undefined> {
    const newHash = needsNewHash(stored.hash) ? await hashPassword(password) : undefined;

    return withCampus(this.db, stored.campusId, async (tx) => {
      const [user] = await tx
        .select(userColumns)
        .from(userPassword)
        .innerJoin(appUser, eq(appUser.id, userPassword.userId))
        .where(
          and(
            eq(userPassword.userId, stored.userId),
            eq(userPassword.passwordHash, stored.hash),
            inArray(appUser.status, [...SIGN_IN_STATUSES]),
          ),
        )
        .for('update', { of: userPassword });
      if (!user) return undefined;

      if (newHash) {
        await tx
          .update(userPassword)
          .set({ passwordHash: newHash })
          .where(eq(userPassword.userId, user.id));
      }
      return { user, tokens: await this.sessions.start(tx, user, ipHash, userAgent) };
    });
  }
}

type StoredPassword = { userId: string; campusId: string; hash: string };
