import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AuthenticatorChallenge,
  AuthUser,
  RegisterBody,
  ResetPasswordBody,
  SignInBody,
} from '@pulse/contracts';
import { isWeakPassword, type PasswordOwner } from '@pulse/contracts/password-strength';
import {
  and,
  appUser,
  eq,
  inArray,
  userPassword,
  withCampus,
  type Database,
  type Transaction,
} from '@pulse/db';
import { CampusService } from '../campus/campus.service.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../db/db.module.js';
import { AuthenticatorService } from './authenticator.service.js';
import { type Caller, knownBrowser } from './caller.js';
import { deriveOtpKeys, hashIp, hashSubject, type OtpKeys } from './otp-code.js';
import { OtpService, wrongCode } from './otp.service.js';
import { checkPassword, hashPassword, needsNewHash } from './password.js';
import { type RateLimit, RateLimiter } from './rate-limiter.js';
import {
  endSessionsForPasswordReset,
  SessionService,
  SIGN_IN_STATUSES,
  type SignedIn,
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
  // A known browser (caller.ts) is counted by these two instead, so a stranger's tries cannot keep
  // the owner out. Per email too: someone could collect many known browsers
  signInPerBrowser: { name: 'sign-in-browser', max: 10, windowSec: 900 },
  signInPerKnownEmail: { name: 'sign-in-known-email', max: 100, windowSec: 3600 },
  // Bounds the strength checks and hashes one caller can ask for; codes have their own limits
  newPasswordPerIp: { name: 'new-password-ip', max: 300, windowSec: 3600 },
  newPasswordPerBrowser: { name: 'new-password-browser', max: 30, windowSec: 3600 },
  newPasswordPerKnownEmail: { name: 'new-password-known-email', max: 100, windowSec: 3600 },
} as const satisfies Record<string, RateLimit>;

/**
 * Creates accounts with a password, signs in with it and resets it. Hashing takes about 20 ms, so
 * it always runs outside a transaction: a database connection must not wait for it.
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
    private readonly authenticators: AuthenticatorService,
  ) {
    // The same keys as OtpService: for the limits, and to check the known-browser cookie
    this.keys = deriveOtpKeys(config.get('OTP_PEPPER', { infer: true }));
  }

  /** The account exists only after the right code, so nobody can prepare one for your address. */
  async register(input: RegisterBody, caller: Caller): Promise<SignedIn> {
    const { email, firstName, lastName } = input;
    const ipHash = hashIp(this.keys, caller.ip);
    await this.countNewPassword(email, caller);

    const campus = await this.campuses.forEmail(email);
    // Before the code is tried, so a better password can still use it
    refuseWeak(input.password, { email, firstName, lastName, campusName: campus?.name ?? '' });

    // Counted before an unknown address is refused, so it spends the same limits
    await this.codes.countTry(email, caller);
    if (!campus) throw wrongCode();
    const passwordHash = await hashPassword(input.password);

    // Answers are thrown after the commit: a wrong try must count, and a used code stay used
    const result = await withCampus(this.db, campus.id, async (tx) => {
      if (!(await this.codes.useCode(tx, input, 'register'))) return 'wrong-code';

      // The insert decides: a SELECT first would race with another sign-up for this address
      const [user] = await tx
        .insert(appUser)
        .values({ campusId: campus.id, email, firstName, lastName })
        .onConflictDoNothing({ target: appUser.email })
        .returning(userColumns);
      if (!user) return 'account-exists';

      await tx.insert(userPassword).values({ userId: user.id, campusId: campus.id, passwordHash });
      const from = { ipHash, userAgent: caller.userAgent, secondFactor: false };
      return { user, tokens: await this.sessions.start(tx, user, from) };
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

  /**
   * Sets a new password with an emailed code and ends every session. Starts one here, unless the
   * account has an authenticator: then a stolen mailbox must not be enough to get in.
   */
  async reset(
    input: ResetPasswordBody,
    caller: Caller,
  ): Promise<SignedIn | AuthenticatorChallenge> {
    const { email, password } = input;
    await this.countNewPassword(email, caller);

    const campus = await this.campuses.forEmail(email);
    const campusName = campus?.name ?? '';
    // Without the names for now: they are checked after the code, below
    refuseWeak(password, { email, firstName: '', lastName: '', campusName });

    await this.codes.countTry(email, caller);
    if (!campus) throw wrongCode();
    const passwordHash = await hashPassword(password);

    const result = await withCampus(this.db, campus.id, async (tx) => {
      if (!(await this.codes.useCode(tx, input, 'reset'))) return undefined;
      const [account] = await tx
        .select({ user: userColumns, firstName: appUser.firstName, lastName: appUser.lastName })
        .from(appUser)
        .where(and(eq(appUser.email, email), inArray(appUser.status, [...SIGN_IN_STATUSES])))
        // An admin's role change locks the account and then its sessions. Same order here, or the
        // two could deadlock
        .for('share', { of: appUser });
      if (!account) return undefined;

      // Again with the names, only now: before the right code, the answer would tell a stranger
      // about them. Thrown here, so the rollback keeps the code usable
      const { user, firstName, lastName } = account;
      refuseWeak(password, {
        email,
        firstName: firstName ?? '',
        lastName: lastName ?? '',
        campusName,
      });

      // The hash before the sessions, see endSessionsForPasswordReset. An insert when there is no
      // password yet: an appointed admin, or an account from before passwords (ADR 0015)
      await tx
        .insert(userPassword)
        .values({ userId: user.id, campusId: campus.id, passwordHash })
        .onConflictDoUpdate({ target: userPassword.userId, set: { passwordHash } });
      await endSessionsForPasswordReset(tx, user.id);
      const ipHash = hashIp(this.keys, caller.ip);
      return this.sessionOrChallenge(tx, user, passwordHash, ipHash, caller.userAgent);
    });
    if (!result) throw wrongCode();
    return result;
  }

  private async countNewPassword(email: string, caller: Caller): Promise<void> {
    const browser = knownBrowser(this.keys, email, caller);
    await this.limiter.hitAll(
      [[LIMITS.newPasswordPerIp, hashIp(this.keys, caller.ip)]],
      browser
        ? {
            own: [LIMITS.newPasswordPerBrowser, browser],
            shared: [LIMITS.newPasswordPerKnownEmail, hashSubject(this.keys, 'email', email)],
          }
        : undefined,
    );
  }

  /** Every failure is one 400 after the same work, so nothing tells who has an account. */
  async signIn(input: SignInBody, caller: Caller): Promise<SignedIn | AuthenticatorChallenge> {
    const { email, password } = input;
    const ipHash = hashIp(this.keys, caller.ip);
    const emailHash = hashSubject(this.keys, 'email', email);
    const browser = knownBrowser(this.keys, email, caller);
    const spent = await this.limiter.hitAll(
      [
        [LIMITS.signInPerIp, ipHash],
        [LIMITS.signInPerEmailAndIp, hashSubject(this.keys, 'email+ip', `${email} ${ipHash}`)],
        // Last: a blocked IP must not keep spending it, which would block the owner
        [LIMITS.signInPerEmail, emailHash],
      ],
      browser
        ? {
            own: [LIMITS.signInPerBrowser, browser],
            shared: [LIMITS.signInPerKnownEmail, emailHash],
          }
        : undefined,
    );

    const campus = await this.campuses.forEmail(email);
    const stored = campus && (await this.storedPassword(campus.id, email));
    const right = await checkPassword(password, stored?.hash);
    const result =
      stored && right
        ? await this.finishPasswordStep(stored, password, ipHash, caller.userAgent)
        : undefined;
    if (!result) {
      throw new BadRequestException({
        message: 'Wrong email or password',
        code: 'INVALID_CREDENTIALS',
      });
    }

    await Promise.all(spent.map(([limit, subject]) => this.limiter.giveBack(limit, subject)));
    return result;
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

  // Starts a session, or asks for a code when there is an authenticator. Also replaces a hash made
  // with older settings. Undefined for a blocked account or a password that is no longer right.
  // The row is locked: a password reset waits, then ends the session made here
  private async finishPasswordStep(
    stored: StoredPassword,
    password: string,
    ipHash: string,
    userAgent: string | undefined,
  ): Promise<SignedIn | AuthenticatorChallenge | undefined> {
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
      return this.sessionOrChallenge(tx, row.user, newHash ?? row.hash, ipHash, userAgent);
    });
    if (!result || !('changedTo' in result)) return result;

    // Changed since we read it. Another sign-in may only have renewed it, so check the new one
    if (!(await checkPassword(password, result.changedTo))) return undefined;
    return this.finishPasswordStep(
      { ...stored, hash: result.changedTo },
      password,
      ipHash,
      userAgent,
    );
  }

  // Call it with the password row locked, see AuthenticatorService
  private async sessionOrChallenge(
    tx: Transaction,
    user: AuthUser,
    passwordHash: string,
    ipHash: string,
    userAgent: string | undefined,
  ): Promise<SignedIn | AuthenticatorChallenge> {
    const challenge = await this.authenticators.challengeFor(tx, user, passwordHash);
    if (challenge) return challenge;
    const from = { ipHash, userAgent, secondFactor: false };
    return { user, tokens: await this.sessions.start(tx, user, from) };
  }
}

function refuseWeak(password: string, owner: PasswordOwner): void {
  if (!isWeakPassword(password, owner)) return;
  throw new BadRequestException({
    message: 'This password is too easy to guess',
    code: 'WEAK_PASSWORD',
  });
}

type StoredPassword = { userId: string; campusId: string; hash: string };
