import { randomBytes } from 'node:crypto';
import {
  authenticatorUri,
  checkAppCode,
  hashRecoveryCode,
  makeRecoveryCodes,
  makeSecret,
} from './authenticator.js';

// The SHA-1 secret of RFC 6238, appendix B: the text 12345678901234567890 in base32
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const at = (sec: number) => new Date(sec * 1000);

describe('checkAppCode', () => {
  // The RFC lists 8 digits; an app shows the last 6
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('knows the code of RFC 6238 at second %i', (sec, code) => {
    expect(checkAppCode(RFC_SECRET, code, 0, at(sec))).toBe(Math.floor(sec / 30));
  });

  it('accepts a phone clock up to one step off, not two', () => {
    const step = 37037036; // of 1111111109
    const middle = step * 30 + 15;
    expect(checkAppCode(RFC_SECRET, '081804', 0, at(middle - 30))).toBe(step);
    expect(checkAppCode(RFC_SECRET, '081804', 0, at(middle + 30))).toBe(step);
    expect(checkAppCode(RFC_SECRET, '081804', 0, at(middle - 60))).toBeUndefined();
    expect(checkAppCode(RFC_SECRET, '081804', 0, at(middle + 60))).toBeUndefined();
  });

  it('refuses a code whose step was used, and every older one', () => {
    const step = 37037036;
    const now = at(step * 30);
    expect(checkAppCode(RFC_SECRET, '081804', step - 1, now)).toBe(step);
    expect(checkAppCode(RFC_SECRET, '081804', step, now)).toBeUndefined();
    expect(checkAppCode(RFC_SECRET, '081804', step + 1, now)).toBeUndefined();
  });

  it('refuses text that is not 6 digits', () => {
    for (const code of ['', '81804', '0818040', 'abcdef']) {
      expect(checkAppCode(RFC_SECRET, code, 0, at(1111111109))).toBeUndefined();
    }
  });
});

describe('makeSecret and authenticatorUri', () => {
  it('makes 160 random bits an app can read', () => {
    const secret = makeSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(makeSecret()).not.toBe(secret);

    const uri = new URL(authenticatorUri(secret, 'nusrat@student.aiub.edu'));
    expect(uri.protocol + uri.host).toBe('otpauth:totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Pulse:nusrat@student.aiub.edu');
    // Apps assume these values, and some ignore the URI when they differ
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      issuer: 'Pulse',
      secret,
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
  });
});

describe('recovery codes', () => {
  const key = randomBytes(32);

  it('makes 10 different ones that are easy to copy by hand', () => {
    const codes = makeRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){2}$/);
    }
  });

  it('hashes the same code however it is typed, and differently for each person', () => {
    const hash = hashRecoveryCode(key, 'ana', 'k0mq-21hp-9fwa');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRecoveryCode(key, 'ana', ' KOMQ 2LHP 9FWA ')).toBe(hash);
    expect(hashRecoveryCode(key, 'ana', 'k0mq-21hp-9fwb')).not.toBe(hash);
    expect(hashRecoveryCode(key, 'ben', 'k0mq-21hp-9fwa')).not.toBe(hash);
  });
});
