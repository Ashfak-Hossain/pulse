import { describe, expect, it } from 'vitest';
import { isWeakPassword } from '../src/password-strength.js';

const person = {
  email: 'nusrat.jahan@aiub.test',
  firstName: 'Nusrat',
  lastName: 'Jahan',
  campusName: 'American International University-Bangladesh',
};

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
