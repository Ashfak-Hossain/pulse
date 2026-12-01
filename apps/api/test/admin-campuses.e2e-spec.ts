import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, campusSchema, type CreateCampus } from '@pulse/contracts';
import {
  and,
  appUser,
  auditLog,
  campus,
  createDb,
  eq,
  outboxEvent,
  sql,
  type Database,
} from '@pulse/db';
import { parseEvent } from '@pulse/events';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { App } from 'supertest/types.js';
import { inject } from 'vitest';
import { configureApp } from '../src/app.setup.js';
import { AppModule } from '../src/app.module.js';
import { OTP_MAILER } from '../src/auth/otp-mailer.js';
import { RateLimiter } from '../src/auth/rate-limiter.js';
import { DATABASE } from '../src/db/db.module.js';
import { recordingMailer, signIn } from './support/sign-in.js';

// Every state-changing request must come from the app's own origin (OriginGuard)
const origin = process.env.APP_ORIGIN ?? '';

// Shared database, files run in parallel: every slug here carries this file's run id
const run = randomUUID().slice(0, 8);
// The platform admin and a campus admin sign in on a campus of their own
const homeCampus = randomUUID();
const homeDomain = `home-${run}.pulse.test`;

function newCampus(label: string): CreateCampus {
  return {
    name: `Admin E2E ${label}`,
    slug: `admin-${label}-${run}`,
    emailDomains: [`${label}-${run}.pulse.test`],
    timezone: 'Asia/Dhaka',
    location: { lat: 23.8223, lng: 90.4274 },
  };
}

describe('POST /admin/campuses, against a real database', () => {
  let app: INestApplication<App>;
  // pulse_app cannot read outbox_event, so checks go through the owner
  let owner: Database;
  const failSlug = `admin-fail-${run}`;
  const trigger = `e2e_fail_outbox_${run}`;
  const mailer = recordingMailer();
  const as = { platformAdmin: '', platformAdminId: '', campusAdmin: '' };

  const post = (body: unknown, cookie: string | null = as.platformAdmin) => {
    const req = request(app.getHttpServer()).post('/admin/campuses').set('Origin', origin);
    return (cookie === null ? req : req.set('Cookie', cookie)).send(body as object);
  };
  // The role is read on every request, so the cookie signed in a moment ago carries it
  async function signInAs(role: 'campus_admin' | 'platform_admin', email: string) {
    const device = await signIn(app, mailer, origin, email);
    await owner.update(appUser).set({ role }).where(eq(appUser.id, device.userId));
    return device;
  }

  const campusesWithSlug = (slug: string) =>
    owner.select().from(campus).where(eq(campus.slug, slug));
  const outboxRowsForSlug = (slug: string) =>
    owner
      .select()
      .from(outboxEvent)
      .where(sql`${outboxEvent.payload}->>'slug' = ${slug}`);

  beforeAll(async () => {
    owner = createDb(inject('ownerUrl'));
    // Test-only: refuses the outbox insert for one slug, so the rollback can be seen.
    // Names and the slug come from randomUUID, never from input
    await owner.execute(
      sql.raw(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.payload->>'slug' = '${failSlug}' THEN
            RAISE EXCEPTION 'e2e: outbox insert refused';
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER ${trigger} BEFORE INSERT ON outbox_event
          FOR EACH ROW EXECUTE FUNCTION ${trigger}();
      `),
    );

    await owner.insert(campus).values({
      id: homeCampus,
      name: `Admin E2E home ${run}`,
      slug: `admin-home-${run}`,
      emailDomains: [homeDomain],
      location: { x: 90.4274, y: 23.8223 },
      timezone: 'Asia/Dhaka',
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE)
      .useFactory({ factory: () => createDb(inject('appUrl')) })
      // Rate limits have their own e2e file; here they would only need a Redis container
      .overrideProvider(RateLimiter)
      .useValue({ hit: () => Promise.resolve() })
      .overrideProvider(OTP_MAILER)
      .useValue(mailer)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const platformAdmin = await signInAs('platform_admin', `padmin@${homeDomain}`);
    as.platformAdmin = platformAdmin.access;
    as.platformAdminId = platformAdmin.userId;
    as.campusAdmin = (await signInAs('campus_admin', `cadmin@${homeDomain}`)).access;
  }, 120_000);

  afterAll(async () => {
    await owner
      ?.execute(
        sql.raw(
          `DROP TRIGGER IF EXISTS ${trigger} ON outbox_event; DROP FUNCTION IF EXISTS ${trigger}();`,
        ),
      )
      .catch(() => undefined);
    await app?.close();
    await owner?.$client.end();
  });

  it('stores the campus and one CampusCreated outbox row the relay can publish', async () => {
    const body = newCampus('ok');
    const res = await post(body).expect(201);

    const created = campusSchema.parse(res.body);
    expect(created).toEqual({ id: expect.any(String) as string, ...body });

    const [row] = await campusesWithSlug(body.slug);
    expect(row).toMatchObject({
      id: created.id,
      name: body.name,
      location: { x: 90.4274, y: 23.8223 },
    });

    const outbox = await owner
      .select()
      .from(outboxEvent)
      .where(eq(outboxEvent.aggregateId, created.id));
    expect(outbox).toHaveLength(1);
    const [event] = outbox;
    expect(event).toMatchObject({
      aggregate: 'campus',
      type: 'CampusCreated',
      version: 1,
      topic: 'campuses',
      key: created.id,
      publishedAt: null,
      attempts: 0,
    });
    // The eventId is the outbox row's own id, never the campus id
    expect(event?.id).not.toBe(created.id);

    // The new campus's first audit row names the platform admin, who belongs to another campus
    const audit = await owner
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.campusId, created.id), eq(auditLog.action, 'campus.create')));
    expect(audit).toEqual([
      expect.objectContaining({ actorId: as.platformAdminId, metadata: { slug: body.slug } }),
    ]);

    // Mirrors toRecord() in apps/worker/src/relay/record.ts: the row read back as an envelope
    const parsed = parseEvent({
      eventId: event?.id,
      type: event?.type,
      version: event?.version,
      occurredAt: event?.createdAt.toISOString(),
      payload: event?.payload,
    });
    expect(parsed).toEqual({
      kind: 'ok',
      event: expect.objectContaining({
        payload: { campusId: created.id, name: body.name, slug: body.slug, timezone: 'Asia/Dhaka' },
      }) as unknown,
    });
  });

  it('answers 401 without a session, even with the retired admin token, and writes nothing', async () => {
    const body = newCampus('noauth');
    const res = await post(body, null).expect(401);
    expect(apiErrorSchema.parse(res.body)).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Unauthorized',
    });
    await request(app.getHttpServer())
      .post('/admin/campuses')
      .set('Origin', origin)
      .set('Authorization', 'Bearer e2e-admin-token-not-a-secret-0123456789abcdef')
      .send(body)
      .expect(401);
    expect(await campusesWithSlug(body.slug)).toHaveLength(0);
  });

  it('answers 403 to a campus admin, before reading the body', async () => {
    await post({}, as.campusAdmin).expect(403);
  });

  it('answers 400 for an unknown field (a client-chosen id) and writes nothing', async () => {
    const body = { ...newCampus('strict'), id: randomUUID() };
    const res = await post(body).expect(400);
    expect(apiErrorSchema.parse(res.body).statusCode).toBe(400);
    expect(await campusesWithSlug(body.slug)).toHaveLength(0);
  });

  it('two requests for one slug at once: one 201, one 409, one outbox row', async () => {
    const body = newCampus('race');
    // Its own domain, so only the slug clashes (a shared domain is refused by its own check)
    const twin = { ...body, name: 'Other name', emailDomains: [`race-twin-${run}.pulse.test`] };
    const [a, b] = await Promise.all([post(body), post(twin)]);

    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const conflict = a.status === 409 ? a : b;
    // Fixed text: never the slug, never PostgreSQL's message
    expect(apiErrorSchema.parse(conflict.body)).toEqual({
      statusCode: 409,
      error: 'Conflict',
      message: 'A campus with this slug already exists',
    });
    expect(await campusesWithSlug(body.slug)).toHaveLength(1);
    expect(await outboxRowsForSlug(body.slug)).toHaveLength(1);
  });

  // Sign-in finds the campus by email domain; two owners would lock both campuses out
  it('answers 409 when another campus already owns an email domain, and writes nothing', async () => {
    const first = newCampus('domain-a');
    await post(first).expect(201);
    const second = {
      ...newCampus('domain-b'),
      emailDomains: [`fresh-${run}.pulse.test`, ...first.emailDomains],
    };

    const res = await post(second).expect(409);
    expect(apiErrorSchema.parse(res.body).message).toBe(
      'An email domain already belongs to another campus',
    );
    expect(await campusesWithSlug(second.slug)).toHaveLength(0);
    expect(await outboxRowsForSlug(second.slug)).toHaveLength(0);
  });

  it('two campuses with one new email domain at once: one 201, one 409', async () => {
    const domain = `shared-${run}.pulse.test`;
    const a = { ...newCampus('shared-a'), emailDomains: [domain] };
    const b = { ...newCampus('shared-b'), emailDomains: [domain] };

    const statuses = (await Promise.all([post(a), post(b)])).map((res) => res.status);
    expect(statuses.sort()).toEqual([201, 409]);
  });

  it('rolls the campus back when the outbox insert fails', async () => {
    const body = { ...newCampus('fail'), slug: failSlug };
    const res = await post(body).expect(500);
    expect(apiErrorSchema.parse(res.body)).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal Server Error',
    });
    expect(await campusesWithSlug(failSlug)).toHaveLength(0);
    expect(await outboxRowsForSlug(failSlug)).toHaveLength(0);
  });

  // The contract's limits must fit inside the event's, or createEvent throws and a valid body gets 500
  it('accepts the largest valid body (contract limits fit the event schema)', async () => {
    const slug = `max-${run}-`.padEnd(64, 'x');
    const body = { ...newCampus('max'), name: 'N'.repeat(200), slug };
    await post(body).expect(201);
    expect(await outboxRowsForSlug(slug)).toHaveLength(1);
  });
});
