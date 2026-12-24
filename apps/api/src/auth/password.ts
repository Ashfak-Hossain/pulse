import { randomBytes } from 'node:crypto';
import { normalizePassword } from '@pulse/contracts/password-strength';
import { argon2id, hash, needsRehash, verify } from 'argon2';

// OWASP's Argon2id settings: 19 MiB, 2 passes, 1 lane (about 20 ms). Stored inside every hash,
// so raising them later keeps old hashes working (see needsNewHash). But an old hash is then checked
// faster than the dummy below, which tells who has an account until all are renewed
const HASH_SETTINGS = { type: argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

// Checked when there is no real hash, so "no such account" takes as long as "wrong password".
// Made at startup from a password nobody knows, with today's settings
const dummyHash = await hashPassword(randomBytes(32).toString('hex'));

/** Takes about 20 ms: never call it inside a database transaction. */
export async function hashPassword(password: string): Promise<string> {
  return hash(normalizePassword(password), HASH_SETTINGS);
}

/** Pass undefined when there is no account or no password: the answer is no, in the same time. */
export async function checkPassword(
  password: string,
  storedHash: string | undefined,
): Promise<boolean> {
  const right = await verify(storedHash ?? dummyHash, normalizePassword(password));
  return right && storedHash !== undefined;
}

/** True for a hash made with older settings. Only a right password can replace it. */
export function needsNewHash(storedHash: string): boolean {
  return needsRehash(storedHash, HASH_SETTINGS);
}
