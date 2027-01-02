import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  type CodePurpose,
  meSchema,
  otpRequestAcceptedSchema,
  signedInResultSchema,
} from '@pulse/contracts';
import {
  appUser,
  authSession,
  campus,
  createDb,
  emailOtp,
  eq,
  outboxEvent,
  sql,
  userPassword,
  withCampus,
  type Database,
} from '@pulse/db';
import { hash as argon2Hash } from 'argon2';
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
import { cookieValue, recordingMailer, requestCode } from './support/sign-in.js';

const origin = process.env.APP_ORIGIN ?? '';
const run = randomUUID().slice(0, 8);
// Names this file's API in pg_stat_activity: other files use the same database at the same time
const appName = `password-auth-${run}`;
const domain = `password-${run}.test`;
const PASSWORD = 'tea-boat-lamp-river';
const NEW_PASSWORD = 'moon-desk-fern-cloud';

const wrongCode = {
  statusCode: 400,
  error: 'Bad Request',
  message: 'Invalid or expired code',
};
// Every failed sign-in must look the same, so none tells who has an account
const wrongCredentials = {
  statusCode: 400,
  error: 'Bad Request',
  message: 'Wrong email or password',
  code: 'INVALID_CREDENTIALS',
};

// Ten at a time: hundreds of password checks one after another are slow
async function inBatches(count: number, send: (i: number) => Promise<unknown>): Promise<void> {
  for (let start = 0; start < count; start += 10) {
    const size = Math.min(10, count - start);
    await Promise.all(Array.from({ length: size }, (_, i) => send(start + i)));
  }
}

describe('Email and password over HTTP', () => {
  let app: INestApplication<App>;
  let owner: Database;
  let redisContainer: StartedTestContainer;
  let redis: Redis;
  let campusId: string;
  const mailer = recordingMailer();

  const post = (path: string, body: object, ip = '203.0.113.1') =>
    request(app.getHttpServer())
      .post(path)
      .set('Origin', origin)
      // One trusted proxy (TRUST_PROXY=1), so this is the caller's IP
      .set('X-Forwarded-For', ip)
      .send(body);
  const newEmail = () => `student-${randomUUID().slice(0, 8)}@${domain}`;

  type Code = { requestId: string; code: string };
  const codeFor = (email: string, purpose: CodePurpose = 'register'): Promise<Code> =>
    requestCode(app, mailer, origin, email, purpose);
  // As typed by someone who never asked for a code
  const guess = (): Code => ({ requestId: randomUUID(), code: '123456' });
  const wrong = ({ requestId, code }: Code): Code => ({
    requestId,
    code: code === '000000' ? '000001' : '000000',
  });

  const register = (email: string, { requestId, code }: Code, change: object = {}) =>
    post('/auth/register', {
      email,
      requestId,
      code,
      password: PASSWORD,
      firstName: 'Nusrat',
      lastName: 'Jahan',
      ...change,
    });
  const signIn = (email: string, password = PASSWORD, ip?: string) =>
    post('/auth/sign-in', { email, password }, ip);
  const reset = (email: string, { requestId, code }: Code, password = NEW_PASSWORD) =>
    post('/auth/password/reset', { email, requestId, code, password });
  const me = (access: string) => request(app.getHttpServer()).get('/me').set('Cookie', access);
  const cookiesOf = (res: request.Response) => [res.headers['set-cookie'] ?? []].flat();

  async function newAccount(): Promise<string> {
    const email = newEmail();
    await register(email, await codeFor(email)).expect(201);
    return email;
  }

  const usersWith = (email: string) => owner.select().from(appUser).where(eq(appUser.email, email));
  async function hashOf(email: string): Promise<string | undefined> {
    const [row] = await owner
      .select({ hash: userPassword.passwordHash })
      .from(userPassword)
      .innerJoin(appUser, eq(appUser.id, userPassword.userId))
      .where(eq(appUser.email, email));
    return row?.hash;
  }

  /** Takes a limit that has counted something to far over its maximum, for everyone it counted. */
  async function fill(...limits: string[]): Promise<void> {
    for (const limit of limits) {
      const keys = await redis.keys(`rl:${limit}:*`);
      expect(keys, limit).not.toEqual([]);
      for (const key of keys) await redis.set(key, 10_000, 'KEEPTTL');
    }
  }

  /** Resolves once this many queries with this text wait for a row that the test holds. */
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

  beforeAll(async () => {
    redisContainer = await new GenericContainer('redis:8.10-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start();
    const redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    redis = new Redis(redisUrl);

    owner = createDb(inject('ownerUrl'));
    const [created] = await owner
      .insert(campus)
      .values({
        name: 'Riverside College',
        slug: `password-${run}`,
        emailDomains: [domain],
        location: { x: 90.4274, y: 23.8223 },
        timezone: 'Asia/Dhaka',
      })
      .returning({ id: campus.id });
    if (!created) throw new Error('campus not created');
    campusId = created.id;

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

  describe('POST /auth/register', () => {
    it('creates the account with its names and signs in', async () => {
      const email = newEmail();
      const res = await register(email, await codeFor(email)).expect(201);
      const { user } = signedInResultSchema.parse(res.body);
      expect(user).toMatchObject({ campusId, email, role: 'student', status: 'pending_profile' });

      const access = cookieValue([res.headers['set-cookie'] ?? []].flat(), 'pulse_at');
      const me = await request(app.getHttpServer()).get('/me').set('Cookie', access).expect(200);
      expect(meSchema.parse(me.body)).toMatchObject({ firstName: 'Nusrat', lastName: 'Jahan' });
      expect(await hashOf(email)).toMatch(/^\$argon2id\$/);
    });

    it('refuses a wrong code and creates nothing', async () => {
      const email = newEmail();
      const res = await register(email, wrong(await codeFor(email))).expect(400);
      expect(res.body).toEqual(wrongCode);
      expect(await usersWith(email)).toEqual([]);
    });

    it('refuses a weak password without using up the code', async () => {
      const email = newEmail();
      const code = await codeFor(email);
      // More often than one code may be tried: a refused password is not a try
      for (let i = 0; i < 6; i++) {
        const res = await register(email, code, { password: 'Riverside2026' }).expect(400);
        expect(apiErrorSchema.parse(res.body).code).toBe('WEAK_PASSWORD');
      }
      await register(email, code).expect(201);
    });

    it('leaves an existing account as it is', async () => {
      const email = await newAccount();
      const before = await hashOf(email);
      const res = await register(email, await codeFor(email), {
        password: 'other-boat-lamp-river',
        firstName: 'Someone',
      }).expect(409);
      expect(apiErrorSchema.parse(res.body).code).toBe('ACCOUNT_EXISTS');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await hashOf(email)).toBe(before);
      expect((await usersWith(email)).map((user) => user.firstName)).toEqual(['Nusrat']);
    });

    it('makes one account when the form is sent twice at once', async () => {
      const email = newEmail();
      const code = await codeFor(email);
      const results = await Promise.all([register(email, code), register(email, code)]);
      expect(results.map((res) => res.status).sort()).toEqual([201, 400]);
      expect(await usersWith(email)).toHaveLength(1);
    });

    // Otherwise a register code would open an existing account without its password
    it('keeps the kinds of code apart', async () => {
      const email = await newAccount();
      const { requestId, code } = await codeFor(email, 'register');
      expect((await reset(email, { requestId, code }).expect(400)).body).toEqual(wrongCode);

      // Not 409: a reset code does not even prove enough to hear that the account exists
      const refused = await register(email, await codeFor(email, 'reset')).expect(400);
      expect(refused.body).toEqual(wrongCode);
    });

    it('stops one IP that keeps asking for strength checks', async () => {
      const weak = { password: 'password123' };
      await inBatches(300, () => register(newEmail(), guess(), weak).expect(400));
      await register(newEmail(), guess(), weak).expect(429);
    }, 30_000);
  });

  describe('POST /auth/sign-in', () => {
    it('signs in with the right password, in any letter case of the email', async () => {
      const email = await newAccount();
      const res = await signIn(email.toUpperCase()).expect(200);
      expect(signedInResultSchema.parse(res.body).user.email).toBe(email);
      const setCookie = [res.headers['set-cookie'] ?? []].flat();
      const access = cookieValue(setCookie, 'pulse_at');
      await request(app.getHttpServer()).get('/me').set('Cookie', access).expect(200);

      // Signing in again on the same browser ends the session it replaces
      await signIn(email).set('Cookie', access).expect(200);
      await request(app.getHttpServer()).get('/me').set('Cookie', access).expect(401);
    });

    it('gives the same answer for every kind of failure', async () => {
      const email = await newAccount();
      const suspended = await newAccount();
      await owner.update(appUser).set({ status: 'suspended' }).where(eq(appUser.email, suspended));
      // As accounts made by the code sign-in, or by appointing an admin
      const noPassword = newEmail();
      await withCampus(owner, campusId, (tx) =>
        tx.insert(appUser).values({ campusId, email: noPassword }),
      );

      const failures = [
        signIn(email, 'tea-boat-lamp-rivers'),
        signIn(newEmail()),
        signIn(`student@unknown-${run}.test`),
        signIn(noPassword),
        signIn(suspended),
      ];
      for (const res of await Promise.all(failures)) {
        expect(res.status).toBe(400);
        expect(res.body).toEqual(wrongCredentials);
        expect(res.headers['set-cookie']).toBeUndefined();
      }
    });

    it('replaces a hash made with older settings, and the password still works', async () => {
      const email = await newAccount();
      const [user] = await usersWith(email);
      if (!user) throw new Error('no user');
      const old = await argon2Hash(PASSWORD, { memoryCost: 8192, timeCost: 2, parallelism: 1 });
      await owner
        .update(userPassword)
        .set({ passwordHash: old })
        .where(eq(userPassword.userId, user.id));

      await signIn(email, 'tea-boat-lamp-rivers').expect(400);
      expect(await hashOf(email)).toBe(old);
      await signIn(email).expect(200);
      expect(await hashOf(email)).toMatch(/m=19456,/);
      await signIn(email).expect(200);
    });

    // While a sign-in checks the old hash, another one can renew it, or the password can change
    it.each([
      ['still signs in when only the hash is new', PASSWORD, 200],
      ['refuses the old password when it was changed', 'moon-desk-fern-cloud', 400],
    ])('%s', async (_name, passwordNow, status) => {
      const email = await newAccount();
      const [user] = await usersWith(email);
      if (!user) throw new Error('no user');
      const sessionCount = () => owner.$count(authSession, eq(authSession.userId, user.id));
      const before = await sessionCount();
      const newHash = await argon2Hash(passwordNow);

      const answer = await owner.transaction(async (tx) => {
        await tx
          .update(userPassword)
          .set({ passwordHash: newHash })
          .where(eq(userPassword.userId, user.id));
        // Reads the old hash, finds the password right, then waits for the row we hold
        const pending = signIn(email).then((res) => res);
        await waitingOn('user_password', 1);
        return { pending };
      });

      expect((await answer.pending).status).toBe(status);
      expect(await sessionCount()).toBe(before + (status === 200 ? 1 : 0));
    });

    it('stops one IP after ten wrong passwords, and leaves the owner free elsewhere', async () => {
      const email = await newAccount();
      for (let i = 0; i < 10; i++) await signIn(email, 'wrong').expect(400);
      const res = await signIn(email).expect(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await signIn(email, PASSWORD, '203.0.113.2').expect(200);
    });

    it('does not count right passwords as tries', async () => {
      const email = await newAccount();
      for (let i = 0; i < 12; i++) await signIn(email).expect(200);
    });

    it('stops guessing at one account from many IPs', async () => {
      const email = newEmail();
      await inBatches(100, (i) => signIn(email, 'wrong', `198.51.100.${i}`).expect(400));
      await signIn(email, 'wrong', '198.51.100.200').expect(429);
    });

    it('stops one IP that tries many accounts', async () => {
      await inBatches(300, () => signIn(newEmail(), 'wrong').expect(400));
      await signIn(newEmail(), 'wrong').expect(429);
    }, 30_000);
  });

  describe('POST /auth/password/reset', () => {
    it('changes the password, ends every session and signs in here', async () => {
      const email = await newAccount();
      const elsewhere = cookieValue(cookiesOf(await signIn(email).expect(200)), 'pulse_at');

      const res = await reset(email, await codeFor(email, 'reset')).expect(200);
      expect(signedInResultSchema.parse(res.body).user.email).toBe(email);
      await me(cookieValue(cookiesOf(res), 'pulse_at')).expect(200);
      await me(elsewhere).expect(401);
      const reasons = await owner
        .select({ reason: authSession.revokeReason })
        .from(authSession)
        .innerJoin(appUser, eq(appUser.id, authSession.userId))
        .where(eq(appUser.email, email));
      expect(reasons.map((row) => row.reason).sort()).toEqual([
        null,
        'password_reset',
        'password_reset',
      ]);

      await signIn(email, PASSWORD).expect(400);
      await signIn(email, NEW_PASSWORD).expect(200);
    });

    // Accounts made by the code sign-in, or by appointing an admin
    it('sets the first password of an account that has none', async () => {
      const email = newEmail();
      await withCampus(owner, campusId, (tx) => tx.insert(appUser).values({ campusId, email }));
      await reset(email, await codeFor(email, 'reset')).expect(200);
      await signIn(email, NEW_PASSWORD).expect(200);
    });

    it('refuses a weak password, also one made from the name, and keeps the code', async () => {
      const email = newEmail();
      const names = { firstName: 'Shahriar', lastName: 'Tanvirul' };
      await register(email, await codeFor(email), names).expect(201);
      const code = await codeFor(email, 'reset');
      for (const password of ['password123', 'ShahriarTanvirul']) {
        const res = await reset(email, code, password).expect(400);
        expect(apiErrorSchema.parse(res.body).code).toBe('WEAK_PASSWORD');
      }
      // Without the right code, the answer must not depend on the name
      const stranger = await reset(email, wrong(code), 'ShahriarTanvirul').expect(400);
      expect(stranger.body).toEqual(wrongCode);
      await reset(email, code).expect(200);
    });

    it('gives the same answer for every kind of failure and changes nothing', async () => {
      const email = await newAccount();
      const used = await codeFor(email, 'reset');
      await reset(email, used).expect(200);
      const before = await hashOf(email);
      const suspended = await newAccount();
      await owner.update(appUser).set({ status: 'suspended' }).where(eq(appUser.email, suspended));
      const nobody = newEmail();

      const failures = [
        reset(email, used, PASSWORD),
        reset(email, wrong(await codeFor(email, 'reset')), PASSWORD),
        reset(suspended, await codeFor(suspended, 'reset')),
        reset(nobody, guess()),
        reset(`student@unknown-${run}.test`, guess()),
      ];
      for (const res of await Promise.all(failures)) {
        expect(res.status).toBe(400);
        expect(res.body).toEqual(wrongCode);
        expect(res.headers['set-cookie']).toBeUndefined();
      }
      expect(await hashOf(email)).toBe(before);
      expect(await usersWith(nobody)).toEqual([]);
    });

    // The answer cannot say it, and a missing email would look like a slow one
    it('tells an address without an account by email, and sends it no code', async () => {
      const email = newEmail();
      const res = await post('/auth/otp/request', { email, purpose: 'reset' }).expect(202);
      expect(otpRequestAcceptedSchema.parse(res.body).expiresInSec).toBe(600);
      expect(mailer.toldNoAccount).toContain(email);
      expect(mailer.codeFor(email)).toBe('');
    });

    // The sign-in has checked the old password and holds the row while the reset arrives
    it('ends a sign-in with the old password that runs at the same moment', async () => {
      const email = await newAccount();
      const [user] = await usersWith(email);
      const code = await codeFor(email, 'reset');
      const pending = await owner.transaction(async (tx) => {
        await tx
          .select()
          .from(userPassword)
          .where(eq(userPassword.userId, user?.id ?? ''))
          .for('update');
        const answers = [signIn(email).then((res) => res)];
        await waitingOn('user_password', 1);
        answers.push(reset(email, code).then((res) => res));
        await waitingOn('user_password', 2);
        return { answers };
      });
      const [signedIn, changed] = await Promise.all(pending.answers);
      expect([signedIn?.status, changed?.status]).toEqual([200, 200]);
      if (!signedIn || !changed) throw new Error('no answers');
      await me(cookieValue(cookiesOf(signedIn), 'pulse_at')).expect(401);
      await me(cookieValue(cookiesOf(changed), 'pulse_at')).expect(200);
    });

    // An admin's role change locks the account first and its sessions after. In the other order,
    // the two would block each other
    it('waits for a role change that runs at the same moment', async () => {
      const email = await newAccount();
      const [user] = await usersWith(email);
      const userId = user?.id ?? '';
      const code = await codeFor(email, 'reset');
      const { changed } = await owner.transaction(async (tx) => {
        await tx.select().from(appUser).where(eq(appUser.id, userId)).for('update');
        const answer = reset(email, code).then((res) => res);
        await waitingOn('for share of "app_user"', 1);
        await tx
          .update(authSession)
          .set({ revokedAt: sql`now()`, revokeReason: 'role_changed' })
          .where(eq(authSession.userId, userId));
        return { changed: answer };
      });
      expect((await changed).status).toBe(200);
    });
  });

  // Someone who knows an address must not be able to keep its owner out
  describe('a browser that has signed in before', () => {
    async function knownBrowser(email: string): Promise<string> {
      const res = await signIn(email, PASSWORD, '203.0.113.50').expect(200);
      const line = cookiesOf(res).find((cookie) => cookie.startsWith('pulse_browser='));
      expect(line).toMatch(/; Path=\/auth;/);
      expect(line).toMatch(/; HttpOnly; Secure; SameSite=Strict/);
      return cookieValue(cookiesOf(res), 'pulse_browser');
    }

    it('signs in while the address and the IP are blocked', async () => {
      const email = await newAccount();
      const known = await knownBrowser(email);
      for (let i = 0; i < 10; i++) await signIn(email, 'wrong').expect(400);
      await signIn(email).expect(429);
      await signIn(email).set('Cookie', known).expect(200);
      // Known for one address only
      const other = await newAccount();
      for (let i = 0; i < 10; i++) await signIn(other, 'wrong').expect(400);
      await signIn(other).set('Cookie', known).expect(429);

      await fill('sign-in-email', 'sign-in-ip');
      await signIn(email, PASSWORD, '203.0.113.51').expect(429);
      await signIn(email).set('Cookie', known).expect(200);
    });

    it('still gets only ten wrong tries itself', async () => {
      const email = await newAccount();
      const known = await knownBrowser(email);
      for (let i = 0; i < 10; i++) {
        await signIn(email, 'wrong').set('Cookie', known).expect(400);
      }
      await signIn(email).set('Cookie', known).expect(429);
      // And took nothing from the owner's other browsers
      await signIn(email).expect(200);
    });

    it('gets a reset code after a stranger has used up the requests', async () => {
      const email = await newAccount();
      const known = await knownBrowser(email);
      const ask = (ip: string) => post('/auth/otp/request', { email, purpose: 'reset' }, ip);
      // Ten an hour for one address, and the account's own register code was the first
      for (let i = 0; i < 5; i++) await ask('203.0.113.60').expect(202);
      await ask('203.0.113.60').expect(429);
      for (let i = 0; i < 4; i++) await ask('203.0.113.61').expect(202);
      await ask('203.0.113.62').expect(429);

      const res = await ask('203.0.113.60').set('Cookie', known).expect(202);
      const { requestId } = otpRequestAcceptedSchema.parse(res.body);
      const code = { requestId, code: mailer.codeFor(email) };

      await reset(email, guess()).expect(400);
      await fill('otp-verify-ip', 'new-password-ip');
      await reset(email, code).expect(429);
      await reset(email, code).set('Cookie', known).expect(200);
    });

    // Someone with copied cookies can fill the limits that all known browsers share
    it('counts as any other browser once the known ones are over their shared limits', async () => {
      const email = await newAccount();
      const known = await knownBrowser(email);
      const send = {
        signIn: () => signIn(email).set('Cookie', known),
        ask: () => post('/auth/otp/request', { email, purpose: 'reset' }).set('Cookie', known),
        reset: () => reset(email, guess()).set('Cookie', known),
      };
      await send.signIn().expect(200);
      await send.ask().expect(202);
      await send.reset().expect(400);

      await fill('sign-in-known-email', 'otp-request-known-email', 'new-password-known-email');
      await send.signIn().expect(200);
      await send.ask().expect(202);
      await send.reset().expect(400);

      await fill('sign-in-email', 'otp-request-email', 'new-password-ip');
      await send.signIn().expect(429);
      await send.ask().expect(429);
      await send.reset().expect(429);
    });

    it('does not spend the requests of the other known browsers', async () => {
      const email = await newAccount();
      const [first, second] = [await knownBrowser(email), await knownBrowser(email)];
      const ask = (known: string) =>
        post('/auth/otp/request', { email, purpose: 'reset' }).set('Cookie', known);
      for (let i = 0; i < 5; i++) await ask(first).expect(202);
      for (let i = 0; i < 10; i++) await ask(first).expect(429);
      await ask(second).expect(202);

      const choose = (known: string) => reset(email, guess(), 'password123').set('Cookie', known);
      await inBatches(30, () => choose(first).expect(400));
      await choose(first).expect(429);
      await choose(second).expect(400);
    });
  });

  it('keeps passwords and hashes out of answers, logs and events', async () => {
    const lines: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation((...args) => void lines.push(args)),
    );
    const email = newEmail();
    const tooLong = PASSWORD.repeat(10);
    const answers = [
      await register(email, await codeFor(email)),
      await register(email, guess(), { password: tooLong }),
      await signIn(email),
      await signIn(email, `${PASSWORD}-wrong`),
      await signIn(email, tooLong),
      // Broken JSON: the parser's own message quotes the text around the mistake
      await request(app.getHttpServer())
        .post('/auth/sign-in')
        .set('Origin', origin)
        .set('Content-Type', 'application/json')
        .send(`{"password":${PASSWORD}}`),
    ];
    spies.forEach((spy) => spy.mockRestore());

    expect(answers.map((res) => res.status)).toEqual([201, 400, 200, 400, 400, 400]);
    const events = await owner.select().from(outboxEvent);
    const seen = JSON.stringify([answers.map((res) => res.text), lines, events]);
    expect(seen).not.toContain('boat-lamp');
    expect(seen).not.toContain('argon2id');
  });

  it('uses up every register code and starts one session', async () => {
    const email = newEmail();
    await codeFor(email);
    await register(email, await codeFor(email)).expect(201);
    const codes = await owner.select().from(emailOtp).where(eq(emailOtp.email, email));
    expect(codes.every((row) => row.consumedAt !== null)).toBe(true);
    const [user] = await usersWith(email);
    const sessions = await owner
      .select()
      .from(authSession)
      .where(eq(authSession.userId, user?.id ?? ''));
    expect(sessions).toHaveLength(1);
  });
});
