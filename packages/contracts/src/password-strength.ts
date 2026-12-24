// Its own entry point (@pulse/contracts/password-strength): the word lists are large, so only what
// checks a password should load them. The API decides with it, and the web page shows the same answer
// while someone types
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as english from '@zxcvbn-ts/language-en';
import { passwordLimits } from './auth.js';

// zxcvbn scores 0 to 4; 3 means about 10^8 guesses or more
const MIN_SCORE = 3;

const zxcvbn = new ZxcvbnFactory({
  graphs: common.adjacencyGraphs,
  dictionary: { ...common.dictionary, ...english.dictionary },
});

/** What an attacker would try first for this person. Leave a text empty when it is not known. */
export type PasswordOwner = {
  email: string;
  firstName: string;
  lastName: string;
  campusName: string;
};

export type PasswordStrength = 'short' | 'weak' | 'good' | 'strong';

/** Too short, or how hard to guess for someone who knows the owner's name, email and campus. */
export function passwordStrength(password: string, owner: PasswordOwner): PasswordStrength {
  const text = normalizePassword(password);
  // Again after the contract: normalizing can make the text shorter
  if (text.length < passwordLimits.min) return 'short';
  const { score } = zxcvbn.check(text, easyGuesses(owner));
  if (score < MIN_SCORE) return 'weak';
  return score === MIN_SCORE ? 'good' : 'strong';
}

/** The API refuses these. */
export function isWeakPassword(password: string, owner: PasswordOwner): boolean {
  return ['short', 'weak'].includes(passwordStrength(password, owner));
}

/** One spelling per password: keyboards can send the same letter (é, ো) as one code point or two. */
export function normalizePassword(password: string): string {
  return password.normalize('NFC');
}

// zxcvbn looks for whole entries inside the password, so each word is listed on its own too
function easyGuesses(owner: PasswordOwner): string[] {
  const texts = [owner.email, owner.firstName, owner.lastName, owner.campusName, 'pulse'];
  const words = texts.flatMap((text) => text.split(/[^\p{L}\p{M}\p{N}]+/u));
  return [...texts, ...words].filter((word) => word !== '');
}
