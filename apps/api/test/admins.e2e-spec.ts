import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, campusAdminListSchema, campusAdminSchema } from '@pulse/contracts';
import {
  and,
  appUser,
  auditLog,
  authSession,
  campus,
  createDb,
  eq,
  outboxEvent,
  sql,
  type Database,
} from '@pulse/db';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { configureApp } from '../src/app.setup.js';
import { AppModule } from '../src/app.module.js';
import { hashRefreshToken } from '../src/auth/auth-tokens.js';
import { OTP_MAILER } from '../src/auth/otp-mailer.js';
import { RateLimiter } from '../src/auth/rate-limiter.js';
import { DATABASE } from '../src/db/db.module.js';
import {
  cookieValue,
  type Device,
  noLimits,
  recordingMailer,
  signIn,
  turnOnAuthenticator,
} from './support/sign-in.js';

const run = randomUUID().slice(0, 8);
const origin = process.env.APP_ORIGIN ?? '';
const HOUR_MS = 60 * 60_000;

// Shared database, files run in parallel: every campus and address here carries this run id.
// The platform admins this file makes are never demoted to zero, so the real last-admin trigger
// (which counts across every campus) never fires here; its own cases are in the db tests
describe('Appointing and revoking admins over HTTP', () => {
  let app: INestApplication<App>;
  let owner: Database;
  const mailer = recordingMailer();
  // The platform admin lives on campus A and manages campus B
  const campusA = randomUUID();
  const campusB = randomUUID();
  const domainA = `admins-a-${run}.test`;
  const domainB = `admins-b-${run}.test`;
  const as = { platformAdmin: '', platformAdminId: '', campusAdminB: '', studentB: '' };
  let address = 0;
  const newAddress = (domain = domainB) => {
    address += 1;
    return `person-${address}@${domain}`;
  };

  const http = () => request(app.getHttpServer());
  const adminsOf = (campusId: string) => `/admin/campuses/${campusId}/admins`;
  const appoint = (body: object, cookie = as.platformAdmin, campusId = campusB) =>
    http().post(adminsOf(campusId)).set('Origin', origin).set('Cookie', cookie).send(body);
  const revoke = (userId: string, cookie = as.platformAdmin) =>
    http()
      .delete(`${adminsOf(campusB)}/${userId}`)
      .set('Origin', origin)
      .set('Cookie', cookie);
  const signInAs = (email: string) => signIn(app, mailer, origin, email);
  async function signInWithRole(role: 'campus_admin' | 'platform_admin', email: string) {
    const device = await signInAs(email);
    await owner.update(appUser).set({ role }).where(eq(appUser.id, device.userId));
    return turnOnAuthenticator(app, mailer, origin, device);
  }
  const userRow = async (id: string) => {
    const [row] = await owner.select().from(appUser).where(eq(appUser.id, id));
    if (!row) throw new Error(`no user ${id}`);
    return row;
  };
  const auditFor = (userId: string, action: string) =>
    owner
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, userId), eq(auditLog.action, action)));
  const profileEvents = (userId: string) =>
    owner
      .select({ payload: outboxEvent.payload })
      .from(outboxEvent)
      .where(and(eq(outboxEvent.aggregateId, userId), eq(outboxEvent.type, 'ProfileChanged')));
  const isSignedIn = async (device: Device) =>
    (await http().get('/me').set('Cookie', device.access)).status === 200;
  const sessionRow = async (device: Device) => {
    const token = device.refresh.slice('pulse_rt='.length);
    const [row] = await owner
      .select()
      .from(authSession)
      .where(eq(authSession.tokenHash, hashRefreshToken(token)));
    if (!row) throw new Error('no auth_session row for this refresh cookie');
    return row;
  };

  beforeAll(async () => {
    owner = createDb(inject('ownerUrl'));
    await owner.insert(campus).values(
      [
        [campusA, domainA],
        [campusB, domainB],
      ].map(([id = '', domain = '']) => ({
        id,
        name: `Admins campus ${domain}`,
        slug: domain.replace('.test', ''),
        emailDomains: [domain],
        location: { x: 90.4274, y: 23.8223 },
        timezone: 'Asia/Dhaka',
      })),
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE)
      .useFactory({ factory: () => createDb(inject('appUrl')) })
      // Rate limits have their own e2e file; here they would only need a Redis container
      .overrideProvider(RateLimiter)
      .useValue(noLimits)
      .overrideProvider(OTP_MAILER)
      .useValue(mailer)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const platformAdmin = await signInWithRole('platform_admin', `padmin@${domainA}`);
    as.platformAdmin = platformAdmin.access;
    as.platformAdminId = platformAdmin.userId;
    as.campusAdminB = (await signInWithRole('campus_admin', `cadmin@${domainB}`)).access;
    as.studentB = (await signInAs(`student@${domainB}`)).access;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await owner?.$client.end();
  });

  it('answers 401 without a session and 403 to anyone but a platform admin', async () => {
    await http().get(adminsOf(campusB)).expect(401);
    for (const cookie of [as.campusAdminB, as.studentB]) {
      await http().get(adminsOf(campusB)).set('Cookie', cookie).expect(403);
      await appoint({}, cookie).expect(403);
      await revoke(randomUUID(), cookie).expect(403);
    }
  });

  it('appoints a new address as a pending campus admin of another campus', async () => {
    const email = newAddress();
    const res = await appoint({ email }).expect(200);
    const admin = campusAdminSchema.parse(res.body);
    expect(admin).toEqual({
      id: expect.any(String) as string,
      email,
      role: 'campus_admin',
      status: 'pending_profile',
      firstName: null,
      lastName: null,
    });
    expect(await userRow(admin.id)).toMatchObject({ campusId: campusB, role: 'campus_admin' });

    // Campus B's audit log names the platform admin from campus A
    expect(await auditFor(admin.id, 'admin.appoint')).toEqual([
      expect.objectContaining({
        campusId: campusB,
        actorId: as.platformAdminId,
        metadata: { role: 'campus_admin', previousRole: 'student' },
      }),
    ]);
    expect(await profileEvents(admin.id)).toEqual([
      { payload: expect.objectContaining({ role: 'campus_admin', campusId: campusB }) as unknown },
    ]);

    // The pending account is theirs at first sign-in, already with the role
    const device = await signInAs(email);
    expect(device.userId).toBe(admin.id);
    const { access } = await turnOnAuthenticator(app, mailer, origin, device);
    await http().get('/admin/terms').set('Cookie', access).expect(200);
  });

  it('promotes an existing student, ends their sessions, and changes nothing a second time', async () => {
    const email = newAddress();
    const before = await signInAs(email);
    expect(await isSignedIn(before)).toBe(true);

    await appoint({ email }).expect(200);
    expect(await isSignedIn(before)).toBe(false);
    expect(await sessionRow(before)).toMatchObject({ revokeReason: 'role_changed' });

    await appoint({ email }).expect(200);
    expect(await auditFor(before.userId, 'admin.appoint')).toHaveLength(1);
    expect(await profileEvents(before.userId)).toHaveLength(1);
  });

  it('refuses an address off the campus domains, a suspended account and a missing campus', async () => {
    const offDomain = await appoint({ email: newAddress(domainA) }).expect(422);
    expect(apiErrorSchema.parse(offDomain.body).code).toBe('EMAIL_NOT_IN_CAMPUS');

    const email = newAddress();
    const suspended = await signInAs(email);
    await owner
      .update(appUser)
      .set({ status: 'suspended' })
      .where(eq(appUser.id, suspended.userId));
    const notActive = await appoint({ email }).expect(409);
    expect(apiErrorSchema.parse(notActive.body).code).toBe('USER_NOT_ACTIVE');
    expect((await userRow(suspended.userId)).role).toBe('student');

    await appoint({ email: newAddress() }, as.platformAdmin, randomUUID()).expect(404);
    await appoint({ email: newAddress(), role: 'operator' }).expect(400);
    await appoint({ email: newAddress(), campusId: campusA }).expect(400);
  });

  it('lists the campus admins of both kinds, platform admins first', async () => {
    const platform = campusAdminSchema.parse(
      (await appoint({ email: newAddress(), role: 'platform_admin' }).expect(200)).body,
    );
    const res = await http().get(adminsOf(campusB)).set('Cookie', as.platformAdmin).expect(200);
    const { items } = campusAdminListSchema.parse(res.body);

    expect(items).toContainEqual(platform);
    const roles = items.map((item) => item.role);
    expect(roles.lastIndexOf('platform_admin')).toBeLessThan(roles.indexOf('campus_admin'));
    expect(items.map((item) => item.email)).toContain(`cadmin@${domainB}`);
    expect(items.map((item) => item.email)).not.toContain(`student@${domainB}`);
  });

  it('only ever grants: a platform admin appointed as campus admin gets 409', async () => {
    const email = newAddress();
    const platform = campusAdminSchema.parse(
      (await appoint({ email, role: 'platform_admin' }).expect(200)).body,
    );
    const res = await appoint({ email, role: 'campus_admin' }).expect(409);
    expect(apiErrorSchema.parse(res.body).code).toBe('ROLE_DOWNGRADE');
    expect((await userRow(platform.id)).role).toBe('platform_admin');
  });

  it('lets only one of two revokes at once through, with one audit row', async () => {
    const email = newAddress();
    const admin = campusAdminSchema.parse((await appoint({ email }).expect(200)).body);

    const statuses = (await Promise.all([revoke(admin.id), revoke(admin.id)])).map(
      (res) => res.status,
    );
    expect(statuses.sort()).toEqual([204, 404]);
    expect(await auditFor(admin.id, 'admin.revoke')).toHaveLength(1);
  });

  it('revokes an admin back to student and ends their sessions; then 404', async () => {
    const email = newAddress();
    await appoint({ email }).expect(200);
    const admin = await signInAs(email);
    expect(await isSignedIn(admin)).toBe(true);

    await revoke(admin.userId).expect(204);
    expect((await userRow(admin.userId)).role).toBe('student');
    expect(await isSignedIn(admin)).toBe(false);
    expect(await auditFor(admin.userId, 'admin.revoke')).toEqual([
      expect.objectContaining({
        actorId: as.platformAdminId,
        metadata: { previousRole: 'campus_admin' },
      }),
    ]);
    const events = await profileEvents(admin.userId);
    expect(events.at(-1)).toEqual({
      payload: expect.objectContaining({ role: 'student' }) as unknown,
    });

    await revoke(admin.userId).expect(404);
    await revoke(randomUUID()).expect(404);
  });

  // The real trigger counts every campus, so it cannot be cornered in a shared database. This
  // stands in for it with the same SQLSTATE for one user: the API's answer and rollback
  it('answers 409 LAST_PLATFORM_ADMIN and changes nothing when the trigger refuses', async () => {
    const email = newAddress();
    const target = campusAdminSchema.parse(
      (await appoint({ email, role: 'platform_admin' }).expect(200)).body,
    );
    const device = await signInAs(email);
    const trigger = `e2e_last_admin_${run}`;
    await owner.execute(
      sql.raw(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.id = '${target.id}' THEN
            RAISE EXCEPTION 'e2e: last admin'
              USING ERRCODE = 'restrict_violation', CONSTRAINT = 'keep_one_platform_admin';
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER ${trigger} BEFORE UPDATE ON app_user
          FOR EACH ROW EXECUTE FUNCTION ${trigger}();
      `),
    );
    try {
      const res = await revoke(target.id).expect(409);
      expect(apiErrorSchema.parse(res.body).code).toBe('LAST_PLATFORM_ADMIN');
      expect((await userRow(target.id)).role).toBe('platform_admin');
      expect(await isSignedIn(device)).toBe(true);
      expect(await auditFor(target.id, 'admin.revoke')).toHaveLength(0);
    } finally {
      await owner.execute(
        sql.raw(`DROP TRIGGER ${trigger} ON app_user; DROP FUNCTION ${trigger}();`),
      );
    }
  });

  it('lets a platform admin run their own campus, like a campus admin', async () => {
    await http()
      .post('/admin/gates')
      .set('Origin', origin)
      .set('Cookie', as.platformAdmin)
      .send({ name: `Gate ${run}`, location: { lat: 23.8223, lng: 90.4274 } })
      .expect(201);
  });

  describe('admin sessions', () => {
    it('end 12 hours after sign-in, and refreshing does not extend them', async () => {
      const email = newAddress();
      await appoint({ email }).expect(200);
      const admin = await signInAs(email);

      const first = await sessionRow(admin);
      const left = first.expiresAt.getTime() - Date.now();
      // The database clock sets it, and a container's clock may run a little ahead of this one
      expect(Math.abs(left - 12 * HOUR_MS)).toBeLessThan(60_000);
      const maxAge = Number(/; Max-Age=(\d+);/.exec(cookieLine(admin, 'pulse_rt'))?.[1]);
      expect(maxAge).toBeGreaterThan(12 * 3600 - 60);
      expect(maxAge).toBeLessThanOrEqual(12 * 3600);

      const res = await http()
        .post('/auth/refresh')
        .set('Origin', origin)
        .set('Cookie', admin.refresh)
        .expect(204);
      const child = await sessionRow({
        ...admin,
        refresh: cookieValue([res.headers['set-cookie'] ?? []].flat(), 'pulse_rt'),
      });
      expect(child.familyId).toBe(first.familyId);
      expect(child.expiresAt).toEqual(first.expiresAt);
    });

    // A family that began before the role did (a session from before this rule, a role set in
    // psql) must not keep 30 days: its next refresh is cut to 12 hours from now
    it('cut an older 30-day admin session to 12 hours at its next refresh', async () => {
      const email = newAddress();
      await appoint({ email }).expect(200);
      const admin = await signInAs(email);
      const first = await sessionRow(admin);
      await owner
        .update(authSession)
        .set({
          expiresAt: sql`${authSession.createdAt} + interval '30 days' - interval '1 minute'`,
        })
        .where(eq(authSession.id, first.id));

      const res = await http()
        .post('/auth/refresh')
        .set('Origin', origin)
        .set('Cookie', admin.refresh)
        .expect(204);
      const child = await sessionRow({
        ...admin,
        refresh: cookieValue([res.headers['set-cookie'] ?? []].flat(), 'pulse_rt'),
      });
      expect(child.expiresAt.getTime() - Date.now()).toBeLessThan(12 * HOUR_MS + 60_000);
    });

    it('stay 30 days for a rider', async () => {
      const rider = await signInAs(newAddress());
      const left = (await sessionRow(rider)).expiresAt.getTime() - Date.now();
      expect(left).toBeGreaterThan(30 * 24 * HOUR_MS - 60_000);
    });
  });
});

function cookieLine(device: Device, name: string): string {
  return device.setCookie.find((line) => line.startsWith(`${name}=`)) ?? '';
}
