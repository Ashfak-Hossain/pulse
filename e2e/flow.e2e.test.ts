import { randomUUID } from 'node:crypto';
import {
  and,
  appUser,
  auditLog,
  campus,
  createDb,
  emailDelivery,
  eq,
  outboxEvent,
  processedEvent,
  sql,
  type Database,
} from '@pulse/db';
import { TOTP } from 'otpauth';
import { inject, vi } from 'vitest';
import { emailsWithSubject, latestTextTo } from './support/mailpit.js';
import { freePort, runCli, startApp, type LogLine, type RunningApp } from './support/processes.js';

// Every state-changing request must come from the app's own origin (OriginGuard)
const appOrigin = 'http://localhost:5173';

// The whole backbone with the real programs: the admin:grant CLI makes a platform admin, who
// signs in, turns an authenticator on and calls POST /admin/campuses on the built API → outbox →
// relay → Kafka → notifier → RabbitMQ → mailer → Mailpit. Then two crashes are replayed by putting
// the database back the way the crash would have left it, and the email still goes out once. Last,
// the admin loses the phone and authenticator:reset lets them back in. The cases run in order and
// share one campus.

const opsMailTo = 'ops@pulse.test';
const run = randomUUID().slice(0, 8);
// The platform admin's own campus, seeded directly: the first campus has no admin to create it
const homeCampus = {
  id: randomUUID(),
  name: `Flow home ${run}`,
  slug: `flow-home-${run}`,
  emailDomains: [`flow-home-${run}.pulse.test`],
  location: { x: 90.4274, y: 23.8223 },
  timezone: 'Asia/Dhaka',
};
const adminEmail = `admin@flow-home-${run}.pulse.test`;
const password = 'tea-boat-lamp-river';
const newCampus = {
  name: `Flow ${run}`,
  slug: `flow-${run}`,
  emailDomains: [`flow-${run}.pulse.test`],
  timezone: 'Asia/Dhaka',
  location: { lat: 23.8223, lng: 90.4274 },
};
const subject = `New campus on Pulse: ${newCampus.name}`;

let owner: Database;
let api: RunningApp;
let worker: RunningApp;
let apiUrl: string;
// Filled by the first case
let campusId: string;
let eventId: string;
let jobId: unknown;
// The admin's access cookie, once the authenticator is on
let adminCookie: string;

const hasMessage =
  (message: string) =>
  (line: LogLine): boolean =>
    line.msg === message;

beforeAll(async () => {
  owner = createDb(inject('ownerUrl'));
  worker = startApp('worker', {
    NODE_ENV: 'test',
    LOG_LEVEL: 'info',
    KAFKA_BROKERS: inject('kafkaBrokers').join(','),
    KAFKA_REPLICATION_FACTOR: '1',
    KAFKA_MIN_INSYNC_REPLICAS: '1',
    RELAY_DATABASE_URL: inject('relayUrl'),
    RELAY_POLL_MS: '100',
    NOTIFIER_DATABASE_URL: inject('notifierUrl'),
    MAILER_DATABASE_URL: inject('mailerUrl'),
    AMQP_URL: inject('amqpUrl'),
    SMTP_URL: inject('smtpUrl'),
    MAIL_FROM: 'noreply@pulse.test',
    OPS_MAIL_TO: opsMailTo,
  });
  const port = await freePort();
  apiUrl = `http://127.0.0.1:${port}`;
  api = startApp('api', {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATABASE_URL: inject('appUrl'),
    REDIS_URL: inject('redisUrl'),
    OTP_PEPPER: 'flow-e2e-otp-pepper-not-a-secret-0123456789ab',
    JWT_SECRET: 'flow-e2e-jwt-secret-not-a-secret-0123456789ab',
    AUTHENTICATOR_KEY: 'flow-e2e-authenticator-key-not-a-secret-012345',
    APP_ORIGIN: appOrigin,
    SMTP_URL: inject('smtpUrl'),
    MAIL_FROM: 'noreply@pulse.test',
  });
  // The worker starts the notifier after Kafka topics and RabbitMQ are ready, so it is "ready"
  await Promise.all([
    worker.waitForLine(hasMessage('Notifier started')),
    api.waitForHttp(`${apiUrl}/health/ready`),
  ]);
});

function post(path: string, body: object, cookie = ''): Promise<Response> {
  return fetch(`${apiUrl}${path}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', origin: appOrigin },
    body: JSON.stringify(body),
  });
}

function accessCookie(response: Response): string {
  const line = response.headers.getSetCookie().find((c) => c.startsWith('pulse_at='));
  return line?.split(';')[0] ?? '';
}

// The API answers after the mail server took the email, so it is already there
async function emailedCode(email: string): Promise<string> {
  return /^\d{6}$/m.exec((await latestTextTo(email)) ?? '')?.[0] ?? '';
}

/**
 * Sets the admin's first password over HTTP with the code from the email in Mailpit, as an appointed
 * admin does, and returns the access cookie.
 */
async function signIn(email: string): Promise<string> {
  const from = api.lines.length;
  const accepted = await post('/auth/otp/request', { email, purpose: 'reset' });
  expect(accepted.status).toBe(202);
  const { requestId } = (await accepted.json()) as { requestId: string };
  const code = await emailedCode(email);
  // With a mail server set, neither the code nor the address may reach the log
  expect(code).toMatch(/^\d{6}$/);
  const logged = api.lines.slice(from).map((line) => line.text);
  expect(logged.filter((text) => text.includes(email) || text.includes(code))).toEqual([]);
  const reset = await post('/auth/password/reset', { email, requestId, code, password });
  expect(reset.status).toBe(200);
  return accessCookie(reset);
}

/** Turns an authenticator on, with the code an app would show, and returns the new access cookie. */
async function turnOnAuthenticator(cookie: string): Promise<string> {
  const emailed = await post('/auth/authenticator/email-code', {}, cookie);
  expect(emailed.status).toBe(202);
  const { requestId } = (await emailed.json()) as { requestId: string };
  const emailCode = { requestId, code: await emailedCode(adminEmail) };
  const setup = await post('/auth/authenticator/setup', { password, emailCode }, cookie);
  expect(setup.status).toBe(200);
  const { setupToken, secret } = (await setup.json()) as { setupToken: string; secret: string };
  const code = new TOTP({ secret }).generate();
  const on = await post('/auth/authenticator', { setupToken, code }, cookie);
  expect(on.status).toBe(200);
  return accessCookie(on);
}

async function expectAuthenticatorRequired(cookie: string): Promise<void> {
  const refused = await post('/admin/campuses', newCampus, cookie);
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: 'AUTHENTICATOR_REQUIRED' });
}

afterAll(async () => {
  await Promise.allSettled([api?.stop(), worker?.stop()]);
  await owner?.$client.end();
});

// Back to how the row looked before the relay marked it: the relay sends the event again
async function unpublishOutboxRow(): Promise<void> {
  await owner.update(outboxEvent).set({ publishedAt: null }).where(eq(outboxEvent.id, eventId));
}

/**
 * Where every case must end: the row published again (or the relay would resend it forever),
 * the event recorded once, one sent delivery for the first job, and one email in Mailpit.
 */
async function expectHandledOnce(): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await owner
      .select({ publishedAt: outboxEvent.publishedAt })
      .from(outboxEvent)
      .where(eq(outboxEvent.id, eventId));
    expect(row?.publishedAt).toBeInstanceOf(Date);
  });
  const processed = await owner
    .select()
    .from(processedEvent)
    .where(eq(processedEvent.eventId, eventId));
  expect(processed).toHaveLength(1);
  const deliveries = await owner
    .select({ status: emailDelivery.status, jobId: emailDelivery.jobId })
    .from(emailDelivery)
    .where(eq(emailDelivery.dedupeKey, `campus-created:${campusId}`));
  expect(deliveries).toEqual([{ status: 'sent', jobId }]);
  const emails = await emailsWithSubject(subject);
  expect(emails).toHaveLength(1);
  expect(emails[0]?.To.map((to) => to.Address)).toEqual([opsMailTo]);
}

describe('a new campus, from the API to one email', () => {
  it('makes the first platform admin with the CLI, once, and refuses a bad campus', async () => {
    await owner.insert(campus).values(homeCampus);
    const env = { MIGRATION_DATABASE_URL: inject('ownerUrl') };
    const grant = (slug: string) =>
      runCli('api', 'admin-grant', ['--email', adminEmail, '--campus', slug], env);

    const first = await grant(homeCampus.slug);
    expect(first).toMatchObject({ code: 0, stderr: '' });
    // The address never appears in the output (shell history, CI logs)
    expect(first.stdout).not.toContain(adminEmail);
    expect((await grant(homeCampus.slug)).code).toBe(0);

    // One grant on record, however often it runs: the person as their own actor, marked as the CLI
    const [admin] = await owner
      .select({ id: appUser.id, role: appUser.role })
      .from(appUser)
      .where(eq(appUser.email, adminEmail));
    expect(admin?.role).toBe('platform_admin');
    const audit = await owner
      .select({ actorId: auditLog.actorId, metadata: auditLog.metadata })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, admin?.id ?? ''), eq(auditLog.action, 'admin.appoint')));
    expect(audit).toEqual([
      {
        actorId: admin?.id,
        metadata: { role: 'platform_admin', previousRole: 'student', source: 'cli' },
      },
    ]);

    const events = await owner
      .select({ id: outboxEvent.id })
      .from(outboxEvent)
      .where(
        and(eq(outboxEvent.aggregateId, admin?.id ?? ''), eq(outboxEvent.type, 'ProfileChanged')),
      );
    expect(events).toHaveLength(1);

    expect((await grant(`missing-${run}`)).code).toBe(1);
    const offDomain = await runCli(
      'api',
      'admin-grant',
      ['--email', `admin@elsewhere-${run}.pulse.test`, '--campus', homeCampus.slug],
      env,
    );
    expect(offDomain.code).toBe(1);
    // Without --email, Node's own error message would repeat the address
    const bare = await runCli('api', 'admin-grant', [adminEmail], env);
    expect(bare.code).toBe(2);
    expect(bare.stderr).not.toContain(adminEmail);
  });

  it('sends exactly one email for a campus created through the API', async () => {
    const cookie = await signIn(adminEmail);
    await expectAuthenticatorRequired(cookie);
    adminCookie = await turnOnAuthenticator(cookie);
    const response = await post('/admin/campuses', newCampus, adminCookie);
    expect(response.status).toBe(201);
    campusId = ((await response.json()) as { id: string }).id;

    const sent = await worker.waitForLine(hasMessage('Email sent'));
    jobId = sent.jobId;
    // The outbox row's id is the event id (the relay sends it as eventId)
    const [row] = await owner
      .select({ id: outboxEvent.id })
      .from(outboxEvent)
      .where(sql`${outboxEvent.payload}->>'campusId' = ${campusId}`);
    eventId = row?.id ?? '';
    expect(eventId).not.toBe('');
    await expectHandledOnce();
  });

  // The relay crashed after Kafka took the record but before it marked the row published
  it('skips the event when the relay sends it again', async () => {
    const from = worker.lines.length;
    await unpublishOutboxRow();

    const skipped = await worker.waitForLine(hasMessage('Skipped an event already handled'), from);
    expect(skipped).toMatchObject({ eventId, type: 'CampusCreated', result: 'duplicate' });
    await expectHandledOnce();
  });

  // The notifier crashed after RabbitMQ confirmed the job but before its transaction committed:
  // no processed_event row, so the event counts as new and the same job is queued again. The copy
  // comes back through the relay here, not a Kafka redelivery; the handler sees the same event
  // either way, and the redelivery itself is covered in apps/worker/test/notifier.int.test.ts
  it('drops the job when the notifier queues it again', async () => {
    const from = worker.lines.length;
    await owner
      .delete(processedEvent)
      .where(and(eq(processedEvent.consumer, 'notifier'), eq(processedEvent.eventId, eventId)));
    await unpublishOutboxRow();

    const dropped = await worker.waitForLine(
      hasMessage('Email was already sent, dropped this copy'),
      from,
    );
    expect(dropped).toMatchObject({ jobId, result: 'duplicate' });
    await expectHandledOnce();
  });

  it('lets an admin who lost phone and recovery codes back in with the CLI', async () => {
    const env = { MIGRATION_DATABASE_URL: inject('ownerUrl') };
    const reset = (email: string) =>
      runCli('api', 'authenticator-reset', ['--email', email, '--campus', homeCampus.slug], env);

    // With the authenticator on, the password alone opens nothing
    const asked = await post('/auth/sign-in', { email: adminEmail, password });
    expect(await asked.json()).toHaveProperty('challenge');
    expect(accessCookie(asked)).toBe('');

    const first = await reset(adminEmail);
    expect(first).toMatchObject({ code: 0, stderr: '' });
    expect(first.stdout).not.toContain(adminEmail);
    expect((await reset(adminEmail)).code).toBe(0);

    // Signed out everywhere, the password is enough again, and admin routes are closed again
    expect((await fetch(`${apiUrl}/me`, { headers: { cookie: adminCookie } })).status).toBe(401);
    const signedIn = await post('/auth/sign-in', { email: adminEmail, password });
    expect(signedIn.status).toBe(200);
    await expectAuthenticatorRequired(accessCookie(signedIn));

    // One reset on record, although it ran twice
    const audit = await owner
      .select({ actorId: auditLog.actorId, entityId: auditLog.entityId, meta: auditLog.metadata })
      .from(auditLog)
      .innerJoin(appUser, eq(appUser.id, auditLog.entityId))
      .where(and(eq(appUser.email, adminEmail), eq(auditLog.action, 'authenticator.reset')));
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorId).toBe(audit[0]?.entityId);
    expect(audit[0]?.meta).toEqual({ source: 'cli' });

    const unknown = `nobody@flow-home-${run}.pulse.test`;
    const missing = await reset(unknown);
    expect(missing.code).toBe(1);
    expect(missing.stderr).not.toContain(unknown);
    expect((await runCli('api', 'authenticator-reset', [], env)).code).toBe(2);
  });

  it('stops both programs cleanly on SIGTERM', async () => {
    expect(await worker.stop()).toEqual({ code: 0, signal: null });
    expect(worker.lines.some(hasMessage('Worker stopped'))).toBe(true);
    // Nest runs its shutdown hooks, then sends the signal to itself again, so the API ends by
    // SIGTERM rather than exit code 0, with or without hooks: the log line shows they ran
    expect(await api.stop()).toEqual({ code: null, signal: 'SIGTERM' });
    expect(api.lines.some((line) => line.text.includes('Database pool closed'))).toBe(true);
  });
});
