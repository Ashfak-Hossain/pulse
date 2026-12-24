import { hash as argon2Hash } from 'argon2';
import { checkPassword, hashPassword, isWeakPassword, needsNewHash } from './password.js';

const person = {
  email: 'nusrat.jahan@aiub.test',
  firstName: 'Nusrat',
  lastName: 'Jahan',
  campusName: 'American International University-Bangladesh',
};

describe('hashPassword and checkPassword', () => {
  it('accepts the right password and refuses a near miss', async () => {
    const stored = await hashPassword('tea-boat-lamp-river');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await checkPassword('tea-boat-lamp-river', stored)).toBe(true);
    expect(await checkPassword('tea-boat-lamp-rivers', stored)).toBe(false);
  });

  it('salts, so two people with one password get different hashes', async () => {
    expect(await hashPassword('tea-boat-lamp-river')).not.toBe(
      await hashPassword('tea-boat-lamp-river'),
    );
  });

  // Phones and laptops can send the same Bangla or accented letter as one or two code points
  it('accepts the same text typed on another keyboard', async () => {
    const composed = 'caf\u00e9-\u09cb-boat-river';
    const split = 'cafe\u0301-\u09c7\u09be-boat-river';
    expect(await checkPassword(split, await hashPassword(composed))).toBe(true);
  });

  it('says no when there is no stored hash', async () => {
    expect(await checkPassword('tea-boat-lamp-river', undefined)).toBe(false);
  });
});

describe('needsNewHash', () => {
  it('asks for a new hash only when the stored one was made with other settings', async () => {
    const old = await argon2Hash('tea-boat-lamp-river', {
      memoryCost: 8192,
      timeCost: 2,
      parallelism: 1,
    });
    expect(needsNewHash(old)).toBe(true);
    expect(needsNewHash(await hashPassword('tea-boat-lamp-river'))).toBe(false);
  });
});

describe('isWeakPassword', () => {
  it.each([
    ['a common one', 'password123'],
    ['a common one with a capital and a symbol', 'Password@123'],
    ['a keyboard row', 'qwertyuiop'],
    ['the email', 'nusrat.jahan@aiub.test'],
    ['the names', 'JahanNusrat2026'],
    ['the app', 'PulsePool7'],
    ['the campus', 'AmericanInternational1'],
    // Random enough for a good score, so only the length rule refuses it
    ['nine characters', 'xK9$mQ2vL'],
  ])('refuses %s', (_, password) => {
    expect(isWeakPassword(password, person)).toBe(true);
  });

  it.each(['tea-boat-lamp-river', 'xK9$mQ2vLp', 'আমার নৌকা নদীতে ভাসে'])(
    'accepts %s',
    (password) => {
      expect(isWeakPassword(password, person)).toBe(false);
    },
  );

  // The check runs on the event loop: input made to be slow must not hold up other requests
  it('stays fast for the longest password allowed', () => {
    const start = performance.now();
    isWeakPassword('11111111'.repeat(16), person);
    isWeakPassword('p@$$w0rd'.repeat(16), person);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
