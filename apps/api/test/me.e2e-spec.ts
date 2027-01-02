import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, meSchema, preferencesSchema } from '@pulse/contracts';
import {
  and,
  appUser,
  campus,
  createDb,
  eq,
  outboxEvent,
  preference,
  sql,
  zone,
  type Database,
} from '@pulse/db';
import { latLngToCell } from 'h3-js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { configureApp } from '../src/app.setup.js';
import { AppModule } from '../src/app.module.js';
import { OTP_MAILER } from '../src/auth/otp-mailer.js';
import { RateLimiter } from '../src/auth/rate-limiter.js';
import { DATABASE } from '../src/db/db.module.js';
import {
  noLimits,
  recordingMailer,
  signIn as signInOverHttp,
  turnOnAuthenticator,
} from './support/sign-in.js';

const run = randomUUID().slice(0, 8);
const origin = process.env.APP_ORIGIN ?? '';
const domain = `me-${run}.test`;
// A home pin in Kuril, with digits that would stand out anywhere they were stored or logged
const home = { lat: 23.8183417, lng: 90.4209731 };
const preferences = {
  home,
  genderPref: 'same_gender',
  modes: ['cng', 'bus'],
  maxWaitMin: 10,
  maxDetourPct: 30,
  autopilotOn: true,
  quietHours: { start: '22:00', end: '07:00' },
  dailyNotifyBudget: 6,
  shareTextForTraining: false,
};

describe('/me and /me/preferences over HTTP', () => {
  let app: INestApplication<App>;
  let owner: Database;
  const campusId = randomUUID();
  const kurilId = randomUUID();
  const mailer = recordingMailer();
  // Every line the app logs during the run, to prove the home pin never reaches the log
  const logged: string[] = [];

  const http = () => request(app.getHttpServer());
  const profileEvents = (userId: string) =>
    owner
      .select()
      .from(outboxEvent)
      .where(and(eq(outboxEvent.aggregateId, userId), eq(outboxEvent.type, 'ProfileChanged')));

  const newEmail = () => `rider-${randomUUID().slice(0, 8)}@${domain}`;

  async function signIn(email = newEmail()): Promise<{ userId: string; cookie: string }> {
    const { userId, access } = await signInOverHttp(app, mailer, origin, email);
    return { userId, cookie: access };
  }

  beforeAll(async () => {
    owner = createDb(inject('ownerUrl'));
    await owner.insert(campus).values({
      id: campusId,
      name: 'Me campus',
      slug: `me-${run}`,
      emailDomains: [domain],
      location: { x: 90.4274, y: 23.8223 },
      timezone: 'Asia/Dhaka',
    });
    await owner.insert(zone).values({
      id: kurilId,
      campusId,
      name: 'Kuril',
      area: sql`ST_GeomFromText('MULTIPOLYGON(((90.41 23.81, 90.435 23.81, 90.435 23.83, 90.41 23.83, 90.41 23.81)))', 4326)`,
    });

    for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const)
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(JSON.stringify(args));
      });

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
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await owner?.$client.end();
  });

  it('answers 401 without a session', async () => {
    await http().get('/me').expect(401);
    await http().patch('/me').set('Origin', origin).send({ firstName: 'X' }).expect(401);
    await http().get('/me/preferences').expect(401);
    await http().put('/me/preferences').set('Origin', origin).send(preferences).expect(401);
  });

  it('flips a new user to active once the profile is complete, with one ProfileChanged row each time', async () => {
    // Register asks for the names, so only an account made another way (an appointed admin) has none
    const email = newEmail();
    await owner.insert(appUser).values({ campusId, email });
    const { userId, cookie } = await signIn(email);
    const patch = (body: object) =>
      http().patch('/me').set('Origin', origin).set('Cookie', cookie).send(body);

    const before = meSchema.parse((await http().get('/me').set('Cookie', cookie).expect(200)).body);
    expect(before).toMatchObject({ id: userId, status: 'pending_profile', firstName: null });
    expect(before.campus).toEqual({ id: campusId, slug: `me-${run}`, name: 'Me campus' });

    const half = meSchema.parse((await patch({ firstName: 'Nusrat' }).expect(200)).body);
    expect(half.status).toBe('pending_profile');
    const done = meSchema.parse(
      (await patch({ lastName: 'Jahan', gender: 'female', phone: '+8801000000001' }).expect(200))
        .body,
    );
    expect(done).toMatchObject({
      status: 'active',
      firstName: 'Nusrat',
      lastName: 'Jahan',
      phone: '+8801000000001',
    });

    const events = await profileEvents(userId);
    expect(events).toHaveLength(2);
    // The snapshot never carries a name or a phone number
    expect(JSON.stringify(events)).not.toMatch(/Nusrat|Jahan|8801000000001/);
    expect(events.at(-1)?.payload).toMatchObject({
      campusId,
      userId,
      status: 'active',
      zoneId: null,
      homeCell: null,
    });
    await patch({ role: 'campus_admin' }).expect(400);
    await patch({ phone: '01000000001' }).expect(400);
  });

  it('stores the H3 cell and zone of the home pin, never the pin itself', async () => {
    const { userId, cookie } = await signIn();
    // A code, so the app can tell "not set yet" from a wrong route
    const none = await http().get('/me/preferences').set('Cookie', cookie).expect(404);
    expect(apiErrorSchema.parse(none.body).code).toBe('PREFERENCES_NOT_SET');

    const res = await http()
      .put('/me/preferences')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(preferences)
      .expect(200);
    const saved = preferencesSchema.parse(res.body);
    expect(saved).toMatchObject({
      homeZone: { id: kurilId, name: 'Kuril' },
      quietHours: { start: '22:00', end: '07:00' },
      modes: ['cng', 'bus'],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/23\.818|90\.420/);

    const [row] = await owner.select().from(preference).where(eq(preference.userId, userId));
    expect(row?.homeCell).toBe(latLngToCell(home.lat, home.lng, 8));
    expect(row?.zoneId).toBe(kurilId);
    expect(JSON.stringify(row)).not.toMatch(/23\.818|90\.420/);

    const events = await profileEvents(userId);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      zoneId: kurilId,
      homeCell: row?.homeCell,
      genderPref: 'same_gender',
      modes: ['cng', 'bus'],
      autopilotOn: true,
    });
    expect(JSON.stringify(events)).not.toMatch(/23\.818|90\.420/);
    expect(logged.join('\n')).not.toMatch(/23\.818|90\.420/);

    // A second PUT replaces the set; a home outside every zone has no zone
    const far = await http()
      .put('/me/preferences')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ ...preferences, home: { lat: 23.75, lng: 90.39 }, quietHours: null })
      .expect(200);
    expect(preferencesSchema.parse(far.body)).toMatchObject({ homeZone: null, quietHours: null });
    expect(await profileEvents(userId)).toHaveLength(2);
  });

  it('PATCH changes only the fields sent and keeps the home without asking for the pin again', async () => {
    // Register asks for the names, so only an account made another way (an appointed admin) has none
    const email = newEmail();
    await owner.insert(appUser).values({ campusId, email });
    const { userId, cookie } = await signIn(email);
    const patch = (body: object) =>
      http().patch('/me/preferences').set('Origin', origin).set('Cookie', cookie).send(body);
    const homeCellOf = async () =>
      (await owner.select().from(preference).where(eq(preference.userId, userId)))[0]?.homeCell;

    // There is nothing to change before the first full save
    const early = await patch({ maxWaitMin: 15 }).expect(404);
    expect(apiErrorSchema.parse(early.body).code).toBe('PREFERENCES_NOT_SET');

    await http()
      .put('/me/preferences')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(preferences)
      .expect(200);
    const savedCell = await homeCellOf();

    // Fields left out stay as they were, quiet hours included
    const res = await patch({ maxWaitMin: 15 }).expect(200);
    expect(preferencesSchema.parse(res.body)).toMatchObject({
      maxWaitMin: 15,
      quietHours: { start: '22:00', end: '07:00' },
      modes: ['cng', 'bus'],
      homeZone: { id: kurilId, name: 'Kuril' },
    });
    expect(await homeCellOf()).toBe(savedCell);

    // null clears them
    const cleared = await patch({ quietHours: null }).expect(200);
    expect(preferencesSchema.parse(cleared.body).quietHours).toBeNull();

    // A new pin moves the home; outside every zone means no zone
    const moved = await patch({ home: { lat: 23.75, lng: 90.39 } }).expect(200);
    expect(preferencesSchema.parse(moved.body)).toMatchObject({ homeZone: null, maxWaitMin: 15 });
    expect(await homeCellOf()).toBe(latLngToCell(23.75, 90.39, 8));

    await patch({}).expect(400);
    await patch({ homeCell: '883cf13b03fffff' }).expect(400);
    // One ProfileChanged per successful save: the PUT and three PATCHes
    expect(await profileEvents(userId)).toHaveLength(4);
  });

  it.each(['put', 'patch'] as const)(
    'saving preferences (%s) waits for the user row lock, so ProfileChanged rows follow commit order',
    async (method) => {
      const { userId, cookie } = await signIn();
      // PATCH changes a saved set, so it needs one first
      if (method === 'patch') {
        await http()
          .put('/me/preferences')
          .set('Origin', origin)
          .set('Cookie', cookie)
          .send(preferences)
          .expect(200);
      }
      const eventsBefore = (await profileEvents(userId)).length;
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      let signalLocked = (): void => undefined;
      const locked = new Promise<void>((resolve) => (signalLocked = resolve));
      // Hold the lock a running PATCH /me holds (its UPDATE takes NO KEY UPDATE). The preference
      // insert's foreign key check alone does not wait for it; only the explicit row lock does
      const other = owner.transaction(async (tx) => {
        await tx
          .select({ id: appUser.id })
          .from(appUser)
          .where(eq(appUser.id, userId))
          .for('no key update');
        signalLocked();
        await held;
      });
      await locked;

      let saved = false;
      const save = http()
        [method]('/me/preferences')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .send(method === 'put' ? preferences : { maxWaitMin: 20 })
        .expect(200)
        .then(() => (saved = true));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(saved).toBe(false);

      release();
      await Promise.all([other, save]);
      expect(await profileEvents(userId)).toHaveLength(eventsBefore + 1);
    },
  );

  it('refuses a bad preference body and leaves the stored set alone', async () => {
    const { cookie } = await signIn();
    const put = (body: object) =>
      http().put('/me/preferences').set('Origin', origin).set('Cookie', cookie).send(body);
    await put({ ...preferences, maxWaitMin: 61 }).expect(400);
    await put({ ...preferences, modes: [] }).expect(400);
    await put({ ...preferences, homeCell: '883cf13b03fffff' }).expect(400);
    await http().get('/me/preferences').set('Cookie', cookie).expect(404);
  });

  it('keeps a zone that is someone’s home zone from being deleted (409)', async () => {
    const signedIn = await signInOverHttp(app, mailer, origin, newEmail());
    const { userId, access: cookie } = await turnOnAuthenticator(app, mailer, origin, signedIn);
    await http()
      .put('/me/preferences')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(preferences)
      .expect(200);
    await owner.update(appUser).set({ role: 'campus_admin' }).where(eq(appUser.id, userId));
    await http()
      .delete(`/admin/zones/${kurilId}`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .expect(409);
  });
});
