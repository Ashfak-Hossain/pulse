import { randomBytes } from 'node:crypto';
import { passwordLimits } from '@pulse/contracts';
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as english from '@zxcvbn-ts/language-en';
import { argon2id, hash, needsRehash, verify } from 'argon2';

// OWASP's Argon2id settings: 19 MiB, 2 passes, 1 lane (about 20 ms). Stored inside every hash,
// so raising them later keeps old hashes working (see needsNewHash). But an old hash is then checked
// faster than the dummy below, which tells who has an account until all are renewed
const HASH_SETTINGS = { type: argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

// zxcvbn scores 0 to 4; 3 means about 10^8 guesses or more
const MIN_SCORE = 3;

const strength = new ZxcvbnFactory({
  graphs: common.adjacencyGraphs,
  dictionary: { ...common.dictionary, ...english.dictionary },
});

// Checked when there is no real hash, so "no such account" takes as long as "wrong password".
// Made at startup from a password nobody knows, with today's settings
const dummyHash = await hashPassword(randomBytes(32).toString('hex'));

/** What an attacker would try first for this person. */
export type PasswordOwner = {
  email: string;
  firstName: string;
  lastName: string;
  campusName: string;
};

/** Takes about 20 ms: never call it inside a database transaction. */
export async function hashPassword(password: string): Promise<string> {
  return hash(normalize(password), HASH_SETTINGS);
}

/** Pass undefined when there is no account or no password: the answer is no, in the same time. */
export async function checkPassword(
  password: string,
  storedHash: string | undefined,
): Promise<boolean> {
  const right = await verify(storedHash ?? dummyHash, normalize(password));
  return right && storedHash !== undefined;
}

/** True for a hash made with older settings. Only a right password can replace it. */
export function needsNewHash(storedHash: string): boolean {
  return needsRehash(storedHash, HASH_SETTINGS);
}

/** Too short, or easy to guess for someone who knows the owner's name, email and campus. */
export function isWeakPassword(password: string, owner: PasswordOwner): boolean {
  const text = normalize(password);
  // Again after the contract: normalizing can make the text shorter
  if (text.length < passwordLimits.min) return true;
  return strength.check(text, easyGuesses(owner)).score < MIN_SCORE;
}

// One spelling per password: keyboards can send the same letter (é, ো) as one code point or two
function normalize(password: string): string {
  return password.normalize('NFC');
}

// zxcvbn looks for whole entries inside the password, so each word is listed on its own too
function easyGuesses(owner: PasswordOwner): string[] {
  const texts = [owner.email, owner.firstName, owner.lastName, owner.campusName, 'pulse'];
  const words = texts.flatMap((text) => text.split(/[^\p{L}\p{M}\p{N}]+/u));
  return [...texts, ...words].filter((word) => word !== '');
}
