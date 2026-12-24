import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  appUser,
  campus,
  createDb,
  type Transaction,
  userPassword,
  withCampus,
} from '../src/index.js';
import { newCampus, pgErrorCode } from './support/fixtures.js';

// The shape argon2 writes; not the hash of any password
const hash = (char: string) =>
  `$argon2id$v=19$m=19456,t=2,p=1$${char.repeat(22)}$${char.repeat(43)}`;

describe('user_password', () => {
  const owner = createDb(inject('ownerUrl'));
  const app = createDb(inject('appUrl'), { max: 1 });
  const a = newCampus();
  const b = newCampus();
  const newUser = (campusId: string) => ({
    id: randomUUID(),
    campusId,
    email: `p-${randomUUID()}@aiub.edu`,
  });
  const userA = newUser(a.id);
  const userB = newUser(b.id);
  const inA = (work: (tx: Transaction) => Promise<unknown>) =>
    pgErrorCode(withCampus(app, a.id, work));
  const storedHash = async (userId: string) => {
    const [row] = await owner.select().from(userPassword).where(eq(userPassword.userId, userId));
    return row?.passwordHash;
  };

  beforeAll(async () => {
    await owner.insert(campus).values([a, b]);
    await owner.insert(appUser).values([userA, userB]);
    await owner.insert(userPassword).values([
      { userId: userA.id, campusId: a.id, passwordHash: hash('a') },
      { userId: userB.id, campusId: b.id, passwordHash: hash('b') },
    ]);
  });
  afterAll(async () => {
    await owner.delete(appUser).where(inArray(appUser.campusId, [a.id, b.id]));
    await Promise.all([owner.$client.end(), app.$client.end()]);
  });

  it('shows the app nothing without a campus scope, and only its own campus inside one', async () => {
    expect(await app.select().from(userPassword)).toEqual([]);
    const seen = await withCampus(app, a.id, (tx) =>
      tx.select({ userId: userPassword.userId }).from(userPassword),
    );
    expect(seen).toEqual([{ userId: userA.id }]);
  });

  it('lets the app add and replace a hash in its campus, never in another', async () => {
    const user = newUser(a.id);
    await owner.insert(appUser).values(user);
    const row = { userId: user.id, campusId: a.id, passwordHash: hash('c') };
    expect(await inA((tx) => tx.insert(userPassword).values(row))).toBeUndefined();
    const replace = (userId: string) =>
      inA((tx) =>
        tx
          .update(userPassword)
          .set({ passwordHash: hash('d') })
          .where(eq(userPassword.userId, userId)),
      );
    expect(await replace(user.id)).toBeUndefined();
    expect(await storedHash(user.id)).toBe(hash('d'));

    // RLS hides B's row, so the update finds nothing to change
    expect(await replace(userB.id)).toBeUndefined();
    expect(await storedHash(userB.id)).toBe(hash('b'));

    const other = newUser(b.id);
    await owner.insert(appUser).values(other);
    const insertOther = (campusId: string) =>
      inA((tx) =>
        tx.insert(userPassword).values({ userId: other.id, campusId, passwordHash: hash('c') }),
      );
    expect(await insertOther(b.id)).toBe('42501');
    // A user of B filed under campus A: the policy passes, the foreign key pair does not
    expect(await insertOther(a.id)).toBe('23503');
  });

  it('never lets the app delete a hash or move it to another user', async () => {
    expect(await inA((tx) => tx.delete(userPassword))).toBe('42501');
    expect(await inA((tx) => tx.update(userPassword).set({ userId: randomUUID() }))).toBe('42501');
    expect(await inA((tx) => tx.update(userPassword).set({ campusId: b.id }))).toBe('42501');
  });

  it('stores only an argon2id hash, so a plain password can never land here', async () => {
    for (const passwordHash of [
      'tea-boat-lamp-river',
      '',
      hash('a').replace('argon2id', 'argon2i'),
      hash('a').slice(0, 60),
      `${hash('a')}\n`,
    ])
      expect(
        await pgErrorCode(
          owner.update(userPassword).set({ passwordHash }).where(eq(userPassword.userId, userA.id)),
        ),
      ).toBe('23514');
  });

  it('moves updated_at with a new hash, and goes away with its user', async () => {
    const user = newUser(a.id);
    const old = new Date('2026-01-01T00:00:00Z');
    await owner.insert(appUser).values(user);
    await owner
      .insert(userPassword)
      .values({ userId: user.id, campusId: a.id, passwordHash: hash('a'), updatedAt: old });
    await owner
      .update(userPassword)
      .set({ passwordHash: hash('e') })
      .where(eq(userPassword.userId, user.id));
    const [row] = await owner.select().from(userPassword).where(eq(userPassword.userId, user.id));
    expect(row && row.updatedAt > old).toBe(true);

    await owner.delete(appUser).where(eq(appUser.id, user.id));
    expect(await storedHash(user.id)).toBeUndefined();
  });
});
