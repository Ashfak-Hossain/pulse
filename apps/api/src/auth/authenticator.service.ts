import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type AuthenticatorChallenge,
  type AuthenticatorProofBody,
  type AuthenticatorSetup,
  type AuthenticatorSetupBody,
  type AuthenticatorStatus,
  type AuthUser,
  isAdminRole,
  type SignInCodeBody,
  type TurnOnAuthenticatorBody,
} from '@pulse/contracts';
import {
  and,
  appUser,
  eq,
  inArray,
  userAuthenticator,
  userPassword,
  withCampus,
  type Database,
  type Transaction,
} from '@pulse/db';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { DATABASE } from '../db/db.module.js';
import {
  type AuthenticatorKeys,
  authenticatorUri,
  checkAppCode,
  deriveAuthenticatorKeys,
  hashRecoveryCode,
  makeRecoveryCodes,
  makeSecret,
} from './authenticator.js';
import type { Caller } from './caller.js';
import { deriveOtpKeys, hashIp, type OtpKeys } from './otp-code.js';
import { OtpService } from './otp.service.js';
import { checkPassword } from './password.js';
import { type Hit, type RateLimit, RateLimiter } from './rate-limiter.js';
import { openToken, seal, sealToken, unseal } from './sealed.js';
import {
  endSessionsForNewAuthenticator,
  SessionService,
  SIGN_IN_STATUSES,
  type SignedIn,
  type SignedInUser,
  type SessionTokens,
  userColumns,
} from './session.service.js';

// A right answer gives its hit back
const LIMITS = {
  // Codes are counted per user. Only someone with the right password gets that far, so a stranger
  // cannot keep the owner out
  appCode: { name: 'authenticator-code', max: 5, windowSec: 900 },
  // 3 of a million codes are right at any moment: 30 tries a day find one about once in 11,000 days
  appCodePerDay: { name: 'authenticator-code-day', max: 30, windowSec: 86_400 },
  // Apart from the app's codes, so that using those up does not block the way back in. 60 random
  // bits cannot be guessed, so no limit for the day
  recoveryCode: { name: 'recovery-code', max: 5, windowSec: 900 },
  // Counted per device, before the password is checked: a stolen session must not become a place to
  // guess it, and can block at most the device it was taken from
  password: { name: 'password-again', max: 10, windowSec: 900 },
} as const satisfies Record<string, RateLimit>;

const SETUP_TTL_SEC = 600;
const CHALLENGE_TTL_SEC = 300;

// What the sealed tokens hold. A setup belongs to the device that started it: turning on ends that
// device's session, so the same token never works twice
const setupSchema = z.strictObject({ familyId: z.uuid(), secret: z.string() });
const challengeSchema = z.strictObject({
  userId: z.uuid(),
  campusId: z.uuid(),
  passwordMark: z.string(),
});

/**
 * The second step after the password (ADR 0016): turns an authenticator app on and off, and checks
 * its codes.
 *
 * Every transaction locks in the same order, or two could block each other: app_user,
 * user_password, user_authenticator, auth_session. Sign-in is the exception: it takes app_user last,
 * because the foreign key of its new auth_session row locks it. So turnOn and the
 * authenticator:reset command lock app_user only FOR SHARE, which lets that lock pass.
 *
 * setup locks email_otp last and a password reset locks it first. That is safe, because each locks
 * only the codes of its own purpose.
 *
 * Sign-in holds the password row. So while an authenticator is turned on, a sign-in either finishes
 * first and is signed out again, or waits and then sees that it needs a code.
 */
@Injectable()
export class AuthenticatorService {
  private readonly keys: AuthenticatorKeys;
  private readonly otpKeys: OtpKeys;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    config: ConfigService<Env, true>,
    private readonly limiter: RateLimiter,
    private readonly sessions: SessionService,
    private readonly emailedCodes: OtpService,
  ) {
    this.keys = deriveAuthenticatorKeys(config.get('AUTHENTICATOR_KEY', { infer: true }));
    this.otpKeys = deriveOtpKeys(config.get('OTP_PEPPER', { infer: true }));
  }

  async status(user: SignedInUser): Promise<AuthenticatorStatus> {
    const [row] = await withCampus(this.db, user.campusId, (tx) =>
      tx
        .select({ hashes: userAuthenticator.recoveryCodeHashes })
        .from(userAuthenticator)
        .where(eq(userAuthenticator.userId, user.id)),
    );
    return {
      on: row !== undefined,
      required: isAdminRole(user.role),
      recoveryCodesLeft: row?.hashes.length ?? 0,
    };
  }

  /**
   * What sign-in and reset answer instead of a session when the account has an authenticator.
   * Runs in their transaction, after they locked the password row.
   */
  async challengeFor(
    tx: Transaction,
    user: AuthUser,
    passwordHash: string,
  ): Promise<AuthenticatorChallenge | undefined> {
    const [row] = await tx
      .select({ userId: userAuthenticator.userId })
      .from(userAuthenticator)
      .where(eq(userAuthenticator.userId, user.id));
    if (!row) return undefined;

    const content: z.infer<typeof challengeSchema> = {
      userId: user.id,
      campusId: user.campusId,
      passwordMark: markOf(passwordHash),
    };
    return {
      challenge: sealToken(this.keys.sealKey, 'sign-in', content, CHALLENGE_TTL_SEC),
      expiresInSec: CHALLENGE_TTL_SEC,
    };
  }

  /** The second step of a sign-in: a right code starts the session. */
  async signIn({ challenge, code }: SignInCodeBody, caller: Caller): Promise<SignedIn> {
    const opened = openToken(this.keys.sealKey, 'sign-in', challenge, challengeSchema);
    if (!opened) throw challengeExpired();

    // Before the try is counted: an old challenge must not use up the owner's tries
    const hash = await withCampus(this.db, opened.campusId, (tx) =>
      passwordHashOf(tx, opened.userId),
    );
    if (!isStillThePassword(hash, opened.passwordMark)) throw challengeExpired();

    const spent = await this.countCode(opened.userId, code);
    const signedIn = await withCampus(this.db, opened.campusId, async (tx) => {
      const [row] = await tx
        .select({ user: userColumns, hash: userPassword.passwordHash })
        .from(userPassword)
        .innerJoin(appUser, eq(appUser.id, userPassword.userId))
        .where(
          and(
            eq(userPassword.userId, opened.userId),
            inArray(appUser.status, [...SIGN_IN_STATUSES]),
          ),
        )
        .for('update', { of: userPassword });
      // Again under the lock: a reset may have come in between
      if (!row || !isStillThePassword(row.hash, opened.passwordMark)) return undefined;

      const result = await this.useCode(tx, opened.userId, code);
      // Turned off since the first step: the password is enough again
      if (result === 'off') return undefined;
      if (result === 'wrong') throw wrongAuthenticatorCode();
      const tokens = await this.sessions.start(tx, row.user, {
        ipHash: hashIp(this.otpKeys, caller.ip),
        userAgent: caller.userAgent,
        secondFactor: true,
      });
      return { user: row.user, tokens };
    });
    // Also for a challenge that died in between: no code was checked
    await this.giveBack(spent);
    if (!signedIn) throw challengeExpired();
    return signedIn;
  }

  /**
   * A new secret for the app. Saved only by turnOn, so until then an older app keeps working.
   *
   * The first one also needs a code from the account's mailbox. Otherwise someone with a stolen
   * password could add their own app, and then a password reset would not let the owner back in.
   */
  async setup(
    user: SignedInUser,
    { emailCode, ...proof }: AuthenticatorSetupBody,
    caller: Caller,
  ): Promise<AuthenticatorSetup> {
    if (emailCode) await this.emailedCodes.countTry(user.email, caller);
    const proven = await this.withProof(user, proof, async (tx, isOn) => {
      if (isOn) return true;
      if (!emailCode) return false;
      return this.emailedCodes.useCode(tx, { email: user.email, ...emailCode }, 'authenticator');
    });
    // Thrown after the commit, because the transaction holds the count of wrong tries
    if (!proven) {
      throw new BadRequestException({
        message: 'A valid code from the email is needed',
        code: 'WRONG_EMAIL_CODE',
      });
    }

    const secret = makeSecret();
    const content: z.infer<typeof setupSchema> = { familyId: user.familyId, secret };
    return {
      setupToken: sealToken(this.keys.sealKey, 'setup', content, SETUP_TTL_SEC),
      secret,
      uri: authenticatorUri(secret, user.email),
      expiresInSec: SETUP_TTL_SEC,
    };
  }

  /** Saves the new secret, signs the user out everywhere and starts a session here. */
  async turnOn(
    user: SignedInUser,
    { setupToken, code }: TurnOnAuthenticatorBody,
    caller: Caller,
  ): Promise<{ recoveryCodes: string[]; tokens: SessionTokens }> {
    const setup = openToken(this.keys.sealKey, 'setup', setupToken, setupSchema);
    if (setup?.familyId !== user.familyId) {
      throw new BadRequestException({ message: 'Start the setup again', code: 'SETUP_EXPIRED' });
    }
    // No limit on tries: whoever holds the setup was shown the secret, there is nothing to guess
    // 0: no code of this secret was used yet
    const lastUsedStep = checkAppCode(setup.secret, code, 0);
    if (lastUsedStep === undefined) throw wrongAuthenticatorCode();

    const recovery = this.newRecoveryCodes(user.id);
    const values = {
      secretSealed: seal(this.keys.sealKey, secretContext(user.id), setup.secret),
      lastUsedStep,
      recoveryCodeHashes: recovery.hashes,
      turnedOnAt: new Date(),
    };

    const tokens = await withCampus(this.db, user.campusId, async (tx) => {
      // Shared, see the class comment. Enough to hold off a role change
      const [current] = await tx
        .select(userColumns)
        .from(appUser)
        .where(eq(appUser.id, user.id))
        .for('share');
      await tx
        .select({ userId: userPassword.userId })
        .from(userPassword)
        .where(eq(userPassword.userId, user.id))
        .for('update');
      await tx
        .insert(userAuthenticator)
        .values({ userId: user.id, campusId: user.campusId, ...values })
        .onConflictDoUpdate({ target: userAuthenticator.userId, set: values });

      // While we waited, a reset or "sign out everywhere" may have ended this session. Then the
      // person asking is perhaps the one who was thrown out. The throw also undoes the insert
      const wasSignedIn = await endSessionsForNewAuthenticator(tx, user);
      if (!current || !wasSignedIn) throw new UnauthorizedException();
      return this.sessions.start(tx, current, {
        ipHash: hashIp(this.otpKeys, caller.ip),
        userAgent: caller.userAgent,
        secondFactor: true,
      });
    });
    return { recoveryCodes: recovery.codes, tokens };
  }

  async replaceRecoveryCodes(user: SignedInUser, proof: AuthenticatorProofBody): Promise<string[]> {
    const { codes, hashes } = this.newRecoveryCodes(user.id);
    await this.withProof(user, proof, async (tx, isOn) => {
      if (!isOn) throw authenticatorOff();
      await tx
        .update(userAuthenticator)
        .set({ recoveryCodeHashes: hashes })
        .where(eq(userAuthenticator.userId, user.id));
    });
    return codes;
  }

  /**
   * Open sessions stay. If this person becomes an admin later, the role change signs them out, and
   * admin routes then need a new authenticator.
   */
  async turnOff(user: SignedInUser, proof: AuthenticatorProofBody): Promise<void> {
    if (isAdminRole(user.role)) {
      throw new ConflictException({
        message: 'Admins must use an authenticator app',
        code: 'AUTHENTICATOR_REQUIRED',
      });
    }
    await this.withProof(user, proof, async (tx, isOn) => {
      if (!isOn) throw authenticatorOff();
      await tx.delete(userAuthenticator).where(eq(userAuthenticator.userId, user.id));
    });
  }

  /**
   * Runs a change only for someone who knows the password and, when an authenticator is on, has a
   * code: a stolen session alone must not be enough. The change gets isOn, and undoes itself and
   * the used code by throwing.
   */
  private async withProof<T>(
    user: SignedInUser,
    { password, code }: Pick<AuthenticatorSetupBody, 'password' | 'code'>,
    change: (tx: Transaction, isOn: boolean) => Promise<T>,
  ): Promise<T> {
    await this.limiter.hit(LIMITS.password, user.familyId);
    const hash = await withCampus(this.db, user.campusId, (tx) => passwordHashOf(tx, user.id));
    if (!(await checkPassword(password, hash))) throw wrongPassword();
    await this.limiter.giveBack(LIMITS.password, user.familyId);

    const spent = code === undefined ? [] : await this.countCode(user.id, code);
    const changed = await withCampus(this.db, user.campusId, async (tx) => {
      // Changed since we checked it, a moment ago
      if ((await passwordHashOf(tx, user.id, 'lock')) !== hash) throw wrongPassword();
      const result = await this.useCode(tx, user.id, code);
      if (result === 'wrong') throw wrongAuthenticatorCode();
      return change(tx, result === 'right');
    });
    await this.giveBack(spent);
    return changed;
  }

  // Checks a code from the app, or a recovery code, and uses it up. The row stays locked until the
  // transaction ends, so of two requests with the same code the second finds it used
  private async useCode(
    tx: Transaction,
    userId: string,
    code: string | undefined,
  ): Promise<'off' | 'wrong' | 'right'> {
    const mine = eq(userAuthenticator.userId, userId);
    const [row] = await tx.select().from(userAuthenticator).where(mine).for('update');
    if (!row) return 'off';
    if (code === undefined) return 'wrong';

    if (isAppCode(code)) {
      const secret = unseal(this.keys.sealKey, secretContext(userId), row.secretSealed);
      if (secret === undefined) {
        throw new Error('An authenticator secret does not open: was AUTHENTICATOR_KEY changed?');
      }
      const lastUsedStep = checkAppCode(secret, code, row.lastUsedStep);
      if (lastUsedStep === undefined) return 'wrong';
      await tx.update(userAuthenticator).set({ lastUsedStep }).where(mine);
      return 'right';
    }

    const used = hashRecoveryCode(this.keys.recoveryKey, userId, code);
    const recoveryCodeHashes = row.recoveryCodeHashes.filter((hash) => hash !== used);
    if (recoveryCodeHashes.length === row.recoveryCodeHashes.length) return 'wrong';
    await tx.update(userAuthenticator).set({ recoveryCodeHashes }).where(mine);
    return 'right';
  }

  private newRecoveryCodes(userId: string): { codes: string[]; hashes: string[] } {
    const codes = makeRecoveryCodes();
    const hashes = codes.map((code) => hashRecoveryCode(this.keys.recoveryKey, userId, code));
    return { codes, hashes };
  }

  private countCode(userId: string, code: string): Promise<Hit[]> {
    return this.limiter.hitAll(
      isAppCode(code)
        ? [
            // The short limit first: once it is full, more tries do not use up the day
            [LIMITS.appCode, userId],
            [LIMITS.appCodePerDay, userId],
          ]
        : [[LIMITS.recoveryCode, userId]],
    );
  }

  private async giveBack(spent: Hit[]): Promise<void> {
    await Promise.all(spent.map(([limit, subject]) => this.limiter.giveBack(limit, subject)));
  }
}

async function passwordHashOf(
  tx: Transaction,
  userId: string,
  lock?: 'lock',
): Promise<string | undefined> {
  const query = tx
    .select({ hash: userPassword.passwordHash })
    .from(userPassword)
    .where(eq(userPassword.userId, userId));
  const [row] = await (lock ? query.for('update') : query);
  return row?.hash;
}

// Anything else that the contract lets through is a recovery code
const isAppCode = (code: string) => /^\d{6}$/.test(code);

// Ties a sealed secret to its user: copied to another row, it does not open
const secretContext = (userId: string) => `secret:${userId}`;

// Says "still the same password" without putting the hash itself in a browser
const markOf = (passwordHash: string) =>
  createHash('sha256').update(passwordHash).digest('base64url');

// False after a reset: whoever started the sign-in knows only the old password
const isStillThePassword = (hash: string | undefined, mark: string) =>
  hash !== undefined && markOf(hash) === mark;

const wrongPassword = () =>
  new BadRequestException({ message: 'Wrong password', code: 'WRONG_PASSWORD' });

const wrongAuthenticatorCode = () =>
  new BadRequestException({ message: 'Wrong or used code', code: 'WRONG_CODE' });

const challengeExpired = () =>
  new BadRequestException({
    message: 'Sign in with your password again',
    code: 'CHALLENGE_EXPIRED',
  });

const authenticatorOff = () =>
  new ConflictException({ message: 'No authenticator app is on', code: 'AUTHENTICATOR_OFF' });
