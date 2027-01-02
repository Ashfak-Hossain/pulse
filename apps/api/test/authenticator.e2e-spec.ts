import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  authenticatorChallengeSchema,
  authenticatorSetupSchema,
  authenticatorStatusSchema,
  recoveryCodesSchema,
  signedInResultSchema,
} from '@pulse/contracts';
import {
  appUser,
  authSession,
  campus,
  createDb,
  eq,
  outboxEvent,
  sql,
  userAuthenticator,
  userPassword,
  type Database,
} from '@pulse/db';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { inject } from 'vitest';
import { configureApp } from '../src/app.setup.js';
import { AppModule } from '../src/app.module.js';
import { OTP_MAILER } from '../src/auth/otp-mailer.js';
import { RateLimiter } from '../src/auth/rate-limiter.js';
import { DATABASE } from '../src/db/db.module.js';
import {
  appCode,
  cookieValue,
  type Device,
  PASSWORD,
  recordingMailer,
  requestCode,
  setupEmailCode,
  signIn,
  turnOnAuthenticator,
} from './support/sign-in.js';

const origin = process.env.APP_ORIGIN ?? '';
const run = randomUUID().slice(0, 8);
// Names this file's API in pg_stat_activity: other files use the same database at the same time
const appName = `authenticator-${run}`;
const domain = `authenticator-${run}.test`;
const NEW_PASSWORD = 'moon-desk-fern-cloud';

type SignedInDevice = Device & { email: string };

describe('Authenticator app over HTTP', () => {
  let app: INestApplication<App>;
  let owner: Database;
  let redisContainer: StartedTestContainer;
  let redis: Redis;
  const mailer = recordingMailer();

  const post = (path: string, body: object, cookie = '') =>
    request(app.getHttpServer()).post(path).set({ Origin: origin, Cookie: cookie }).send(body);
  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(path).set('Cookie', cookie);
  const errorOf = (res: request.Response) => apiErrorSchema.parse(res.body).code;
  const accessOf = (res: request.Response) =>
    cookieValue([res.headers['set-cookie'] ?? []].flat(), 'pulse_at');

  const newEmail = () => `student-${randomUUID().slice(0, 8)}@${domain}`;
  const device = (email: string) => signIn(app, mailer, origin, email);
  const turnOn = (signedIn: SignedInDevice) => turnOnAuthenticator(app, mailer, origin, signedIn);
  async function withAuthenticator() {
    const email = newEmail();
    return { email, ...(await turnOn(await device(email))) };
  }

  const setup = (cookie: string, body: object = {}) =>
    post('/auth/authenticator/setup', { password: PASSWORD, ...body }, cookie);
  const startSetup = async (cookie: string, body?: object) =>
    authenticatorSetupSchema.parse((await setup(cookie, body).expect(200)).body);
  const emailCodeFor = (signedIn: SignedInDevice) => setupEmailCode(app, mailer, origin, signedIn);
  const firstSetup = async (signedIn: SignedInDevice) =>
    startSetup(signedIn.access, { emailCode: await emailCodeFor(signedIn) });
  const passwordStep = (email: string, password = PASSWORD) =>
    post('/auth/sign-in', { email, password });
  const challengeFor = async (email: string, password?: string) =>
    authenticatorChallengeSchema.parse((await passwordStep(email, password).expect(200)).body)
      .challenge;
  const codeStep = (challenge: string, code: string) =>
    post('/auth/sign-in/authenticator', { challenge, code });
  const status = async (cookie: string) =>
    authenticatorStatusSchema.parse((await get('/auth/authenticator', cookie).expect(200)).body);

  const row = async (userId: string) => {
    const [found] = await owner
      .select()
      .from(userAuthenticator)
      .where(eq(userAuthenticator.userId, userId));
    return found;
  };
  const makeAdmin = (userId: string) =>
    owner.update(appUser).set({ role: 'campus_admin' }).where(eq(appUser.id, userId));
  const waitingOn = (text: string, count: number) =>
    vi.waitFor(
      async () => {
        const waiting = await owner.execute(
          sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and application_name = ${appName} and query like ${`%${text}%`}`,
        );
        expect(waiting.rows).toHaveLength(count);
      },
      { timeout: 5000 },
    );
  /** Sends requests that need the user's password row one after another while it is held. */
  async function queued(userId: string, ...sends: (() => request.Test)[]) {
    const { answers } = await owner.transaction(async (tx) => {
      await tx.select().from(userPassword).where(eq(userPassword.userId, userId)).for('update');
      const answers: Promise<request.Response>[] = [];
      for (const send of sends) {
        answers.push(send().then((res) => res));
        await waitingOn('user_password', answers.length);
      }
      return { answers };
    });
    return Promise.all(answers);
  }

  beforeAll(async () => {
    redisContainer = await new GenericContainer('redis:8.10-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start();
    const redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    redis = new Redis(redisUrl);

    owner = createDb(inject('ownerUrl'));
    await owner.insert(campus).values({
      name: 'Authenticator campus',
      slug: `authenticator-${run}`,
      emailDomains: [domain],
      location: { x: 90.4274, y: 23.8223 },
      timezone: 'Asia/Dhaka',
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE)
      .useFactory({ factory: () => createDb(`${inject('appUrl')}?application_name=${appName}`) })
      .overrideProvider(RateLimiter)
      .useFactory({ factory: () => new RateLimiter(redisUrl) })
      .overrideProvider(OTP_MAILER)
      .useValue(mailer)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  }, 120_000);

  beforeEach(async () => {
    await redis.flushdb();
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await redisContainer?.stop();
    await owner?.$client.end();
  });

  describe('turning it on', () => {
    it('signs every other session out and starts one here that used a code', async () => {
      const email = newEmail();
      const laptop = await device(email);
      const phone = await device(email);
      expect(await status(laptop.access)).toEqual({
        on: false,
        required: false,
        recoveryCodesLeft: 0,
      });

      const { setupToken, secret, uri } = await firstSetup(laptop);
      expect(uri).toContain(`secret=${secret}`);
      // Nothing is saved before the app has shown that it has the secret
      expect(await row(laptop.userId)).toBeUndefined();
      const wrong = await post(
        '/auth/authenticator',
        { setupToken, code: appCode(secret, 20) },
        laptop.access,
      ).expect(400);
      expect(errorOf(wrong)).toBe('WRONG_CODE');
      await get('/me', phone.access).expect(200);

      const on = await turnOn(laptop);
      expect(new Set(on.recoveryCodes).size).toBe(10);
      await get('/me', phone.access).expect(401);
      await get('/me', laptop.access).expect(401);
      expect(await status(on.access)).toEqual({ on: true, required: false, recoveryCodesLeft: 10 });
    });

    it('needs the password, and a setup that this device started', async () => {
      const email = newEmail();
      const laptop = await device(email);
      const phone = await device(email);
      expect(errorOf(await setup(laptop.access, { password: 'wrong' }).expect(400))).toBe(
        'WRONG_PASSWORD',
      );

      const { setupToken, secret } = await firstSetup(laptop);
      const body = { setupToken, code: appCode(secret) };
      expect(errorOf(await post('/auth/authenticator', body, phone.access).expect(400))).toBe(
        'SETUP_EXPIRED',
      );
      await post('/auth/authenticator', body).expect(401);
      expect(await row(laptop.userId)).toBeUndefined();
    });

    // Or someone with a leaked password could add their own app, and the owner could not get back in
    it('needs a code from the mailbox the first time, which works once and only for this', async () => {
      const signedIn = await device(newEmail());
      const { email, access } = signedIn;
      const refused = async (emailCode?: object) =>
        errorOf(await setup(access, { emailCode }).expect(400));
      expect(await refused()).toBe('WRONG_EMAIL_CODE');
      const forReset = await requestCode(app, mailer, origin, email, 'reset');
      expect(await refused({ requestId: forReset.requestId, code: forReset.code })).toBe(
        'WRONG_EMAIL_CODE',
      );

      const used = await emailCodeFor(signedIn);
      await setup(access, { emailCode: used }).expect(200);
      expect(await refused(used)).toBe('WRONG_EMAIL_CODE');

      // Each wrong try is saved, although the request fails: after five the code is dead
      const emailCode = await emailCodeFor(signedIn);
      const wrong = { ...emailCode, code: emailCode.code === '000000' ? '000001' : '000000' };
      for (let i = 0; i < 5; i++) expect(await refused(wrong)).toBe('WRONG_EMAIL_CODE');
      expect(await refused(emailCode)).toBe('WRONG_EMAIL_CODE');

      // Without a session nobody can have this email sent
      await post('/auth/authenticator/email-code', {}).expect(401);
      await post('/auth/otp/request', { email, purpose: 'authenticator' }).expect(400);
    });

    it('replaces one only with a code, and the old app works until the new one is confirmed', async () => {
      const signedIn = await withAuthenticator();
      const { email, access, secret, recoveryCodes } = signedIn;
      expect(errorOf(await setup(access).expect(400))).toBe('WRONG_CODE');
      // The mailbox is only for the first one
      const emailCode = await emailCodeFor(signedIn);
      expect(errorOf(await setup(access, { emailCode }).expect(400))).toBe('WRONG_CODE');

      const next = await startSetup(access, { code: recoveryCodes[0] });
      await codeStep(await challengeFor(email), appCode(secret, 1)).expect(200);

      const code = appCode(next.secret);
      await post('/auth/authenticator', { setupToken: next.setupToken, code }, access).expect(200);
      const challenge = await challengeFor(email);
      await codeStep(challenge, recoveryCodes[1] ?? '').expect(400);
      await codeStep(challenge, appCode(next.secret, 1)).expect(200);
    });

    // In either order, nobody stays signed in with the password alone
    it.each(['first', 'second'])('leaves no session of a sign-in that came %s', async (order) => {
      const email = newEmail();
      const laptop = await device(email);
      const { setupToken, secret } = await firstSetup(laptop);
      const turnItOn = () =>
        post('/auth/authenticator', { setupToken, code: appCode(secret) }, laptop.access);
      const signInNow = () => passwordStep(email);

      const answers = await queued(
        laptop.userId,
        ...(order === 'first' ? [signInNow, turnItOn] : [turnItOn, signInNow]),
      );
      expect(answers.map((res) => res.status)).toEqual([200, 200]);
      const live = await owner
        .select({ secondFactor: authSession.secondFactor })
        .from(authSession)
        .where(sql`${authSession.userId} = ${laptop.userId} and ${authSession.revokedAt} is null`);
      expect(live).toEqual([{ secondFactor: true }]);
    });

    // Someone with a stolen session must not get a new one out of it while the owner resets
    it('fails when a password reset ends the session first', async () => {
      const email = newEmail();
      const thief = await device(email);
      const { setupToken, secret } = await firstSetup(thief);
      const { requestId, code } = await requestCode(app, mailer, origin, email, 'reset');
      const [reset, turnedOn] = await queued(
        thief.userId,
        () => post('/auth/password/reset', { email, requestId, code, password: NEW_PASSWORD }),
        () => post('/auth/authenticator', { setupToken, code: appCode(secret) }, thief.access),
      );
      expect([reset?.status, turnedOn?.status]).toEqual([200, 401]);
      expect(await row(thief.userId)).toBeUndefined();
    });
  });

  describe('signing in with it', () => {
    it('sets no cookie before the code', async () => {
      const { email, userId, secret } = await withAuthenticator();
      const first = await passwordStep(email).expect(200);
      expect(first.headers['set-cookie']).toBeUndefined();
      const { challenge } = authenticatorChallengeSchema.parse(first.body);

      expect(errorOf(await codeStep(challenge, appCode(secret, 20)).expect(400))).toBe(
        'WRONG_CODE',
      );
      const second = await codeStep(challenge, appCode(secret, 1)).expect(200);
      expect(signedInResultSchema.parse(second.body).user.id).toBe(userId);
      await get('/me', accessOf(second)).expect(200);
    });

    it('accepts a code once, also when it comes twice at the same moment', async () => {
      const { email, secret } = await withAuthenticator();
      const challenge = await challengeFor(email);
      const code = appCode(secret, 1);
      const both = await Promise.all([codeStep(challenge, code), codeStep(challenge, code)]);
      expect(both.map((res) => res.status).sort()).toEqual([200, 400]);
    });

    it('accepts each recovery code once', async () => {
      const { email, recoveryCodes } = await withAuthenticator();
      const typed = (recoveryCodes[3] ?? '').toUpperCase().replaceAll('-', ' ');
      const signedIn = await codeStep(await challengeFor(email), typed).expect(200);
      expect((await status(accessOf(signedIn))).recoveryCodesLeft).toBe(9);
      await codeStep(await challengeFor(email), typed).expect(400);
    });

    it('sends a challenge that is not ours, or from before a reset, back to the password', async () => {
      const { email, secret, recoveryCodes } = await withAuthenticator();
      const old = await challengeFor(email);
      // Always another character, and not the last one: its spare bits can change without effect
      const changed = old.slice(0, 20) + (old[20] === 'A' ? 'B' : 'A') + old.slice(21);
      expect(errorOf(await codeStep(changed, '123456').expect(400))).toBe('CHALLENGE_EXPIRED');

      const { requestId, code } = await requestCode(app, mailer, origin, email, 'reset');
      const reset = await post('/auth/password/reset', {
        email,
        requestId,
        code,
        password: NEW_PASSWORD,
      }).expect(200);
      // The mailbox alone is not enough: the password is new, but nobody is signed in
      expect(reset.headers['set-cookie']).toBeUndefined();
      const { challenge } = authenticatorChallengeSchema.parse(reset.body);

      // Far over the limits and all at once: someone with the old password cannot use up the
      // owner's tries
      const tries = Array.from({ length: 20 }, () => [appCode(secret, 20), recoveryCodes[0] ?? '']);
      const refused = await Promise.all(tries.flat().map((code) => codeStep(old, code)));
      expect(new Set(refused.map(errorOf))).toEqual(new Set(['CHALLENGE_EXPIRED']));
      await codeStep(challenge, appCode(secret, 1)).expect(200);
      await codeStep(challenge, recoveryCodes[0] ?? '').expect(200);
      await passwordStep(email).expect(400);
      await passwordStep(email, NEW_PASSWORD).expect(200);
    });

    // Any code would do otherwise, and the session would count as one that used a code
    it('goes back to the password when it was turned off in between', async () => {
      const { email, access, secret, recoveryCodes } = await withAuthenticator();
      const challenge = await challengeFor(email);
      const proof = { password: PASSWORD, code: recoveryCodes[0] };
      await post('/auth/authenticator/turn-off', proof, access).expect(204);
      const refused = await codeStep(challenge, appCode(secret, 1)).expect(400);
      expect(errorOf(refused)).toBe('CHALLENGE_EXPIRED');
      expect(refused.headers['set-cookie']).toBeUndefined();
    });

    it('refuses a suspended account', async () => {
      const { email, userId, secret } = await withAuthenticator();
      const challenge = await challengeFor(email);
      await owner.update(appUser).set({ status: 'suspended' }).where(eq(appUser.id, userId));
      await codeStep(challenge, appCode(secret, 1)).expect(400);
    });
  });

  describe('limits', () => {
    it('stops after five wrong codes, over every way to try one', async () => {
      const { email, access, secret, recoveryCodes } = await withAuthenticator();
      const challenge = await challengeFor(email);
      // A right one does not count
      await codeStep(challenge, recoveryCodes[0] ?? '').expect(200);
      for (let i = 0; i < 4; i++) await codeStep(challenge, appCode(secret, 20)).expect(400);
      await setup(access, { code: appCode(secret, 20) }).expect(400);

      await codeStep(challenge, appCode(secret, 1)).expect(429);
      await post(
        '/auth/authenticator/turn-off',
        { password: PASSWORD, code: appCode(secret, 1) },
        access,
      ).expect(429);

      // Recovery codes are counted apart, so the way back in stays open
      await codeStep(challenge, recoveryCodes[1] ?? '').expect(200);
      for (let i = 0; i < 5; i++) await codeStep(challenge, 'aaaa-aaaa-aaaa').expect(400);
      await codeStep(challenge, recoveryCodes[2] ?? '').expect(429);
    });

    it('stops after thirty wrong codes in a day', async () => {
      const { email, secret } = await withAuthenticator();
      const challenge = await challengeFor(email);
      for (let i = 0; i < 30; i++) {
        if (i > 0 && i % 5 === 0) await redis.del(await redis.keys('rl:authenticator-code:*'));
        await codeStep(challenge, appCode(secret, 20)).expect(400);
      }
      await redis.del(await redis.keys('rl:authenticator-code:*'));
      await codeStep(challenge, appCode(secret, 1)).expect(429);
    });

    it('stops a stolen session that guesses the password', async () => {
      const email = newEmail();
      const stolen = await device(email);
      const own = await device(email);
      for (let i = 0; i < 10; i++) await setup(stolen.access, { password: 'wrong' }).expect(400);
      await setup(stolen.access).expect(429);
      await firstSetup(own);
    });
  });

  describe('admins', () => {
    it('opens admin routes only to a session that used a code', async () => {
      const email = newEmail();
      const signedIn = await device(email);
      await makeAdmin(signedIn.userId);
      expect(errorOf(await get('/admin/terms', signedIn.access).expect(403))).toBe(
        'AUTHENTICATOR_REQUIRED',
      );
      await get('/me', signedIn.access).expect(200);
      expect((await status(signedIn.access)).required).toBe(true);

      const on = await turnOn(signedIn);
      await get('/admin/terms', on.access).expect(200);
      const refreshed = await post('/auth/refresh', {}, on.refresh).expect(204);
      await get('/admin/terms', accessOf(refreshed)).expect(200);
      const again = await codeStep(await challengeFor(email), appCode(on.secret, 1)).expect(200);
      await get('/admin/terms', accessOf(again)).expect(200);
    });

    it('cannot turn it off', async () => {
      const { userId, access, recoveryCodes } = await withAuthenticator();
      await makeAdmin(userId);
      const body = { password: PASSWORD, code: recoveryCodes[0] };
      const refused = await post('/auth/authenticator/turn-off', body, access).expect(409);
      expect(errorOf(refused)).toBe('AUTHENTICATOR_REQUIRED');
      expect((await status(access)).recoveryCodesLeft).toBe(10);
    });
  });

  it('turns off with the password and a code, and then the password is enough', async () => {
    const { email, access, secret } = await withAuthenticator();
    const turnOff = (body: object) => post('/auth/authenticator/turn-off', body, access);
    const code = appCode(secret, 1);
    await turnOff({ password: 'wrong', code }).expect(400);
    await turnOff({ password: PASSWORD, code: appCode(secret, 20) }).expect(400);
    await turnOff({ password: PASSWORD, code }).expect(204);
    signedInResultSchema.parse((await passwordStep(email).expect(200)).body);
    const again = await turnOff({ password: PASSWORD, code }).expect(409);
    expect(errorOf(again)).toBe('AUTHENTICATOR_OFF');
  });

  it('makes new recovery codes, and the old ones stop working', async () => {
    const { email, access, secret, recoveryCodes } = await withAuthenticator();
    const res = await post(
      '/auth/authenticator/recovery-codes',
      { password: PASSWORD, code: appCode(secret, 1) },
      access,
    ).expect(200);
    const fresh = recoveryCodesSchema.parse(res.body).recoveryCodes;
    expect(fresh).toHaveLength(10);
    const challenge = await challengeFor(email);
    await codeStep(challenge, recoveryCodes[0] ?? '').expect(400);
    await codeStep(challenge, fresh[0] ?? '').expect(200);
  });

  it('keeps secrets, codes and challenges out of logs, events and the table', async () => {
    const lines: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation((...args) => void lines.push(args)),
    );
    const { email, userId, secret, recoveryCodes } = await withAuthenticator();
    const challenge = await challengeFor(email);
    await codeStep(challenge, appCode(secret, 20)).expect(400);
    await codeStep(challenge, recoveryCodes[0] ?? '').expect(200);
    spies.forEach((spy) => spy.mockRestore());

    const stored = [await row(userId), await owner.select().from(outboxEvent)];
    const seen = JSON.stringify([lines, stored]);
    for (const hidden of [
      secret,
      challenge,
      ...recoveryCodes,
      recoveryCodes[1]?.replaceAll('-', ''),
    ])
      expect(seen).not.toContain(hidden);
  });
});
