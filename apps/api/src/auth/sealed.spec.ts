import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { openToken, sealToken, seal, unseal } from './sealed.js';

const key = randomBytes(32);

describe('seal and unseal', () => {
  it('gives the text back, and never the same sealed text twice', () => {
    const sealed = seal(key, 'secret:ana', 'JBSWY3DP');
    expect(unseal(key, 'secret:ana', sealed)).toBe('JBSWY3DP');
    expect(sealed).not.toContain('JBSWY3DP');
    expect(seal(key, 'secret:ana', 'JBSWY3DP')).not.toBe(sealed);
  });

  it('does not open for someone else, with another key, or after any change', () => {
    const sealed = seal(key, 'secret:ana', 'JBSWY3DP');
    expect(unseal(key, 'secret:ben', sealed)).toBeUndefined();
    expect(unseal(randomBytes(32), 'secret:ana', sealed)).toBeUndefined();
    const bytes = Buffer.from(sealed.slice(3), 'base64url');
    for (const at of [0, 12, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(unseal(key, 'secret:ana', `v1.${changed.toString('base64url')}`)).toBeUndefined();
    }
  });

  // GCM accepts shorter tags if asked to, and a 4-byte one can be guessed
  it.each(['', 'v1.', 'v1.AAAA', 'v2.' + 'A'.repeat(80), 'not sealed'])('refuses %j', (text) => {
    expect(unseal(key, 'secret:ana', text)).toBeUndefined();
  });
});

describe('sealToken and openToken', () => {
  const schema = z.strictObject({ userId: z.string() });
  const now = new Date('2027-01-02T10:00:00Z');
  const later = (sec: number) => new Date(now.getTime() + sec * 1000);

  it('works until its end and only for its purpose', () => {
    const token = sealToken(key, 'setup', { userId: 'ana' }, 600, now);
    expect(openToken(key, 'setup', token, schema, later(599))).toEqual({ userId: 'ana' });
    expect(openToken(key, 'setup', token, schema, later(600))).toBeUndefined();
    expect(openToken(key, 'challenge', token, schema, now)).toBeUndefined();
  });

  it('does not open a token whose content has another shape, as after a deploy', () => {
    const token = sealToken(key, 'setup', { user: 'ana' }, 600, now);
    expect(openToken(key, 'setup', token, schema, now)).toBeUndefined();
  });
});
