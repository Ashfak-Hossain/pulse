import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  appUser,
  auditLog,
  campus,
  createDb,
  type Database,
  type Transaction,
  withCampus,
} from '../src/index.js';
import { newCampus, pgErrorCode } from './support/fixtures.js';

type Role = typeof appUser.$inferSelect.role;

// The only file that creates platform admins, and its tests run one after the other, so the
// last-admin trigger (which counts across every campus) sees exactly the admins made here
describe('admin roles', () => {
  const owner = createDb(inject('ownerUrl'));
  const app = createDb(inject('appUrl'), { max: 2 });
  const a = newCampus();
  const b = newCampus();
  const made: string[] = [];

  async function user(
    campusId: string,
    role: Role = 'student',
    status: 'active' | 'suspended' = 'active',
  ) {
    const id = randomUUID();
    made.push(id);
    await owner.insert(appUser).values({
      id,
      campusId,
      email: `u-${id}@aiub.edu`,
      role,
      status,
      firstName: 'Test',
      lastName: 'User',
      gender: 'unspecified',
    });
    return id;
  }
  const roleOf = async (id: string) =>
    (await owner.select({ role: appUser.role }).from(appUser).where(eq(appUser.id, id)))[0]?.role;
  const setRole = (
    tx: Transaction | Database,
    userId: string,
    role: Role,
    actorId: string | null,
  ) => tx.execute(sql`select set_user_role(${userId}, ${role}, ${actorId}) as previous`);
  const demote = (tx: Transaction | Database, id: string) =>
    tx.update(appUser).set({ role: 'student' }).where(eq(appUser.id, id));

  beforeAll(async () => {
    await owner.insert(campus).values([a, b]);
  });
  afterEach(async () => {
    await owner.delete(auditLog).where(inArray(auditLog.actorId, made));
    // The owner deletes: the last-admin trigger guards role and status changes, not DELETE
    await owner.delete(appUser).where(inArray(appUser.id, made.splice(0)));
  });
  afterAll(async () => {
    await Promise.all([owner.$client.end(), app.$client.end()]);
  });

  it('lets the app create a user only as a plain student', async () => {
    const email = `new-${randomUUID()}@aiub.edu`;
    const forged = withCampus(app, a.id, (tx) =>
      tx.insert(appUser).values({ campusId: a.id, email, role: 'platform_admin' }),
    );
    expect(await pgErrorCode(forged)).toBe('42501');

    const [created] = await withCampus(app, a.id, (tx) =>
      tx.insert(appUser).values({ campusId: a.id, email }).returning({ id: appUser.id }),
    );
    made.push(created?.id ?? '');
    expect(await roleOf(created?.id ?? '')).toBe('student');
  });

  it('never lets the app write a role directly, even inside its own campus', async () => {
    const student = await user(a.id);
    const direct = withCampus(app, a.id, (tx) =>
      tx.update(appUser).set({ role: 'campus_admin' }).where(eq(appUser.id, student)),
    );
    expect(await pgErrorCode(direct)).toBe('42501');
  });

  it('changes a role through set_user_role only for a live platform admin', async () => {
    const admin = await user(b.id, 'platform_admin');
    const campusAdmin = await user(a.id, 'campus_admin');
    const suspendedAdmin = await user(b.id, 'platform_admin', 'suspended');
    const student = await user(a.id);

    for (const actor of [campusAdmin, suspendedAdmin, student, randomUUID()]) {
      const refused = withCampus(app, a.id, (tx) => setRole(tx, student, 'campus_admin', actor));
      expect(await pgErrorCode(refused)).toBe('42501');
    }

    // A platform admin of campus B acts on campus A by naming A, and gets the old role back
    const result = await withCampus(app, a.id, (tx) => setRole(tx, student, 'campus_admin', admin));
    expect(result.rows[0]).toEqual({ previous: 'student' });
    expect(await roleOf(student)).toBe('campus_admin');
  });

  it('refuses a target outside the named campus, and makes only a live user an admin', async () => {
    const admin = await user(a.id, 'platform_admin');
    const inB = await user(b.id);
    const suspended = await user(a.id, 'student', 'suspended');

    const wrongCampus = withCampus(app, a.id, (tx) => setRole(tx, inB, 'campus_admin', admin));
    expect(await pgErrorCode(wrongCampus)).toBe('P0002');
    const notLive = withCampus(app, a.id, (tx) => setRole(tx, suspended, 'campus_admin', admin));
    expect(await pgErrorCode(notLive)).toBe('55000');
    expect(await roleOf(inB)).toBe('student');

    // Taking a role away still works on a suspended admin, so unsuspending cannot restore it
    const suspendedAdmin = await user(a.id, 'campus_admin', 'suspended');
    await withCampus(app, a.id, (tx) => setRole(tx, suspendedAdmin, 'student', admin));
    expect(await roleOf(suspendedAdmin)).toBe('student');
  });

  it('lets the owner grant the first platform admin with no actor (the CLI path)', async () => {
    const first = await user(a.id);
    await withCampus(owner, a.id, (tx) => setRole(tx, first, 'platform_admin', null));
    expect(await roleOf(first)).toBe('platform_admin');
  });

  it('refuses to demote, suspend or delete the last platform admin, but not one of two', async () => {
    const only = await user(a.id, 'platform_admin');

    expect(await pgErrorCode(demote(owner, only))).toBe('23001');
    const suspend = owner.update(appUser).set({ status: 'suspended' }).where(eq(appUser.id, only));
    expect(await pgErrorCode(suspend)).toBe('23001');
    const wipe = owner
      .update(appUser)
      .set({ status: 'deleted', email: `deleted+${only}@invalid` })
      .where(eq(appUser.id, only));
    expect(await pgErrorCode(wipe)).toBe('23001');

    const second = await user(b.id, 'platform_admin');
    await demote(owner, only);
    expect(await roleOf(only)).toBe('student');
    expect(await pgErrorCode(demote(owner, second))).toBe('23001');
  });

  it('lets exactly one of two admins demoting each other at the same moment win', async () => {
    const first = await user(a.id, 'platform_admin');
    const second = await user(b.id, 'platform_admin');
    const other = createDb(inject('ownerUrl'), { max: 1 });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let demoted = () => {};
    const firstDemoted = new Promise<void>((resolve) => (demoted = resolve));

    try {
      // The first demotion takes the lock and holds it until its transaction ends
      const one = owner.transaction(async (tx) => {
        await demote(tx, first);
        demoted();
        await held;
      });
      await firstDemoted;
      // The second one starts while the first is still open: its trigger waits on the lock
      const two = other.transaction((tx) => demote(tx, second));
      await waitForAdvisoryLockWaiter();
      release();

      const results = await Promise.allSettled([one, two]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      expect(await pgErrorCode(two)).toBe('23001');
      expect(await roleOf(second)).toBe('platform_admin');
    } finally {
      release();
      await other.$client.end();
    }
  });

  // A login that holds pulse_app's rights under another name (a pooler user, a renamed role)
  // must meet every guard pulse_app meets: they skip only for the table owner
  it('checks a login that is a member of pulse_app exactly like pulse_app', async () => {
    const login = `pulse_proxy_${randomUUID().slice(0, 8)}`;
    await owner.execute(
      sql.raw(`CREATE ROLE ${login} LOGIN PASSWORD '${login}' IN ROLE pulse_app`),
    );
    const url = new URL(inject('appUrl'));
    url.username = login;
    url.password = login;
    const proxy = createDb(url.href, { max: 1 });
    try {
      const student = await user(a.id);
      const forged = withCampus(proxy, a.id, (tx) =>
        tx
          .insert(appUser)
          .values({ campusId: a.id, email: `p-${randomUUID()}@aiub.edu`, role: 'platform_admin' }),
      );
      expect(await pgErrorCode(forged)).toBe('42501');
      const noActor = withCampus(proxy, a.id, (tx) => setRole(tx, student, 'platform_admin', null));
      expect(await pgErrorCode(noActor)).toBe('42501');
      const suspend = withCampus(proxy, a.id, (tx) =>
        tx.update(appUser).set({ status: 'suspended' }).where(eq(appUser.id, student)),
      );
      expect(await pgErrorCode(suspend)).toBe('23514');
      expect(await roleOf(student)).toBe('student');
    } finally {
      await proxy.$client.end();
      await owner.execute(sql.raw(`DROP ROLE ${login}`));
    }
  });

  // Under REPEATABLE READ the count would use the transaction's first snapshot, and two
  // demotions at once could both pass, so the trigger refuses to run there at all
  it('refuses to demote a platform admin outside READ COMMITTED', async () => {
    const first = await user(a.id, 'platform_admin');
    await user(b.id, 'platform_admin');
    const repeatable = owner.transaction((tx) => demote(tx, first), {
      isolationLevel: 'repeatable read',
    });
    expect(await pgErrorCode(repeatable)).toBe('25000');
    expect(await roleOf(first)).toBe('platform_admin');
  });

  it('accepts an audit row whose actor belongs to another campus', async () => {
    const admin = await user(b.id, 'platform_admin');
    await withCampus(app, a.id, (tx) =>
      tx.insert(auditLog).values({
        campusId: a.id,
        actorId: admin,
        action: 'admin.appoint',
        entity: 'app_user',
        entityId: randomUUID(),
      }),
    );
    const rows = await owner.select().from(auditLog).where(eq(auditLog.actorId, admin));
    expect(rows).toHaveLength(1);
  });

  // Polls until a session waits on an advisory lock, so the test never races on a sleep
  async function waitForAdvisoryLockWaiter(): Promise<void> {
    for (let tries = 0; tries < 100; tries += 1) {
      const waiting = await owner.execute(
        sql`select 1 from pg_locks where locktype = 'advisory' and not granted`,
      );
      if (waiting.rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('the second demotion never waited on the lock');
  }
});
