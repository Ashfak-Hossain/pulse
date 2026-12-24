import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, meSchema, signedInResultSchema } from '@pulse/contracts';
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
import { cookieValue, recordingMailer } from './support/sign-in.js';

const origin = process.env.APP_ORIGIN ?? '';
const run = randomUUID().slice(0, 8);
const domain = `password-${run}.test`;
const PASSWORD = 'tea-boat-lamp-river';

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

  async function codeFor(email: string, purpose = 'register'): Promise<string> {
    await post('/auth/otp/request', { email, purpose }).expect(202);
    return mailer.codeFor(email);
  }

  const register = (email: string, code: string, change: object = {}) =>
    post('/auth/register', {
      email,
      code,
      password: PASSWORD,
      firstName: 'Nusrat',
      lastName: 'Jahan',
      ...change,
    });
  const signIn = (email: string, password = PASSWORD, ip?: string) =>
    post('/auth/sign-in', { email, password }, ip);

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
      .useFactory({ factory: () => createDb(inject('appUrl')) })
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
      const code = await codeFor(email);
      const res = await register(email, code === '000000' ? '000001' : '000000').expect(400);
      expect(res.body).toEqual(wrongCode);
      expect(await usersWith(email)).toEqual([]);
    });

    it('refuses a weak password without using up the code', async () => {
      const email = newEmail();
      const code = await codeFor(email);
      // More often than codes may be tried in an hour: a refused password is not a try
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

    // Otherwise a register code would sign in to an existing account without its password
    it('keeps the two kinds of code apart', async () => {
      const email = await newAccount();
      const registerCode = await codeFor(email, 'register');
      const verify = await post('/auth/otp/verify', { email, code: registerCode }).expect(400);
      expect(verify.body).toEqual(wrongCode);

      const fresh = newEmail();
      const refused = await register(fresh, await codeFor(fresh, 'sign_in')).expect(400);
      expect(refused.body).toEqual(wrongCode);
      expect(await usersWith(fresh)).toEqual([]);
    });

    // Five wrong tries at one kind of code must not buy five more at the other
    it('counts tries at a code together with /auth/otp/verify', async () => {
      const email = newEmail();
      for (let i = 0; i < 3; i++) await register(email, '123456').expect(400);
      for (let i = 0; i < 2; i++) {
        await post('/auth/otp/verify', { email, code: '123456' }).expect(400);
      }
      await register(email, '123456').expect(429);
    });

    it('stops one IP that keeps asking for strength checks', async () => {
      const weak = { password: 'password123' };
      await inBatches(300, () => register(newEmail(), '123456', weak).expect(400));
      await register(newEmail(), '123456', weak).expect(429);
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
        await vi.waitFor(
          async () => {
            const waiting = await owner.execute(
              sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%user_password%'`,
            );
            expect(waiting.rows).toHaveLength(1);
          },
          { timeout: 5000 },
        );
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

  it('keeps passwords and hashes out of answers, logs and events', async () => {
    const lines: unknown[] = [];
    const spies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation((...args) => void lines.push(args)),
    );
    const email = newEmail();
    const tooLong = PASSWORD.repeat(10);
    const answers = [
      await register(email, await codeFor(email)),
      await register(email, '123456', { password: tooLong }),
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
