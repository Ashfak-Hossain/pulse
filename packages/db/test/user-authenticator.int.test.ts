import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  appUser,
  authSession,
  campus,
  createDb,
  type Transaction,
  userAuthenticator,
  withCampus,
} from '../src/index.js';
import { newCampus, pgErrorCode } from './support/fixtures.js';

const DENIED = '42501';
const CHECK_FAILED = '23514';
// The shape the API seals; not a real secret
const sealed = (char: string) => `v1.${char.repeat(80)}`;
const hex = (char: string) => char.repeat(64);

describe('user_authenticator', () => {
  const owner = createDb(inject('ownerUrl'));
  const app = createDb(inject('appUrl'), { max: 1 });
  const a = newCampus();
  const b = newCampus();
  const newUser = (campusId: string) => ({
    id: randomUUID(),
    campusId,
    email: `auth-${randomUUID()}@aiub.edu`,
  });
  const userA = newUser(a.id);
  const userB = newUser(b.id);
  const rowOf = (user: { id: string; campusId: string }) => ({
    userId: user.id,
    campusId: user.campusId,
    secretSealed: sealed('a'),
    lastUsedStep: 1,
    recoveryCodeHashes: [hex('1'), hex('2')],
  });
  const inA = (work: (tx: Transaction) => Promise<unknown>) =>
    pgErrorCode(withCampus(app, a.id, work));
  const stored = async (userId: string) => {
    const rows = await owner
      .select()
      .from(userAuthenticator)
      .where(eq(userAuthenticator.userId, userId));
    return rows[0];
  };

  beforeAll(async () => {
    await owner.insert(campus).values([a, b]);
    await owner.insert(appUser).values([userA, userB]);
    await owner.insert(userAuthenticator).values([rowOf(userA), rowOf(userB)]);
  });
  afterAll(async () => {
    await owner.delete(authSession).where(inArray(authSession.campusId, [a.id, b.id]));
    await owner.delete(appUser).where(inArray(appUser.campusId, [a.id, b.id]));
    await Promise.all([owner.$client.end(), app.$client.end()]);
  });

  it('shows the app nothing without a campus scope, and only its own campus inside one', async () => {
    expect(await app.select().from(userAuthenticator)).toEqual([]);
    const seen = await withCampus(app, a.id, (tx) =>
      tx.select({ userId: userAuthenticator.userId }).from(userAuthenticator),
    );
    expect(seen).toEqual([{ userId: userA.id }]);
  });

  it('lets the app add, use and remove one in its campus, never in another', async () => {
    const user = newUser(a.id);
    const other = newUser(b.id);
    await owner.insert(appUser).values([user, other]);
    const use = (userId: string) =>
      inA((tx) =>
        tx
          .update(userAuthenticator)
          .set({ lastUsedStep: 2, recoveryCodeHashes: [hex('2')] })
          .where(eq(userAuthenticator.userId, userId)),
      );
    const remove = (userId: string) =>
      inA((tx) => tx.delete(userAuthenticator).where(eq(userAuthenticator.userId, userId)));

    expect(await inA((tx) => tx.insert(userAuthenticator).values(rowOf(user)))).toBeUndefined();
    expect(await use(user.id)).toBeUndefined();
    expect(await stored(user.id)).toMatchObject({
      lastUsedStep: 2,
      recoveryCodeHashes: [hex('2')],
    });
    expect(await remove(user.id)).toBeUndefined();
    expect(await stored(user.id)).toBeUndefined();

    // RLS hides B's row, so there is nothing to change or remove
    expect(await use(userB.id)).toBeUndefined();
    expect(await remove(userB.id)).toBeUndefined();
    expect(await stored(userB.id)).toMatchObject({ lastUsedStep: 1 });
    expect(await inA((tx) => tx.insert(userAuthenticator).values(rowOf(other)))).toBe(DENIED);
  });

  it('never lets the app move an authenticator to another user', async () => {
    const moved = inA((tx) =>
      tx
        .update(userAuthenticator)
        .set({ userId: userB.id })
        .where(eq(userAuthenticator.userId, userA.id)),
    );
    expect(await moved).toBe(DENIED);
  });

  it('refuses a secret that is not sealed and a recovery code that is not hashed', async () => {
    const set = (values: Partial<typeof userAuthenticator.$inferInsert>) =>
      pgErrorCode(
        owner.update(userAuthenticator).set(values).where(eq(userAuthenticator.userId, userA.id)),
      );
    expect(await set({ secretSealed: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' })).toBe(CHECK_FAILED);
    expect(await set({ recoveryCodeHashes: ['k7mq-2xhp-9fwa'] })).toBe(CHECK_FAILED);
    expect(await set({ recoveryCodeHashes: Array<string>(11).fill(hex('1')) })).toBe(CHECK_FAILED);
    expect(await set({ recoveryCodeHashes: [] })).toBeUndefined();
  });

  it('goes with its user', async () => {
    const user = newUser(a.id);
    await owner.insert(appUser).values(user);
    await owner.insert(userAuthenticator).values(rowOf(user));
    await owner.delete(appUser).where(eq(appUser.id, user.id));
    expect(await stored(user.id)).toBeUndefined();
  });

  // The guard of the admin routes reads this, so a running session must not be able to gain it
  it('fixes second_factor when a session starts', async () => {
    const session = {
      id: randomUUID(),
      campusId: a.id,
      userId: userA.id,
      familyId: randomUUID(),
      tokenHash: randomUUID().replaceAll('-', '').repeat(2),
      ipHash: hex('a'),
      expiresAt: new Date(Date.now() + 60_000),
    };
    expect(await inA((tx) => tx.insert(authSession).values(session))).toBeUndefined();
    const [row] = await owner.select().from(authSession).where(eq(authSession.id, session.id));
    expect(row?.secondFactor).toBe(false);
    const gain = inA((tx) =>
      tx.update(authSession).set({ secondFactor: true }).where(eq(authSession.id, session.id)),
    );
    expect(await gain).toBe(DENIED);
  });
});
