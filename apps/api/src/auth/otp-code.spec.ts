import {
  deriveOtpKeys,
  hashCode,
  hashIp,
  hashSubject,
  makeCode,
  sameHash,
  type SubjectKind,
} from './otp-code.js';

const keys = deriveOtpKeys('ab'.repeat(32));
const email = 'student@aiub.edu';

describe('makeCode', () => {
  it('always gives six digits', () => {
    for (let i = 0; i < 500; i++) expect(makeCode()).toMatch(/^\d{6}$/);
  });

  // A number would turn 000042 into 42, and the user would type a code we never stored
  it.each([
    [0, '000000'],
    [42, '000042'],
    [999_999, '999999'],
  ])('pads %i to %s', (picked, code) => {
    expect(makeCode(() => picked)).toBe(code);
  });

  it('asks the picker for a number below one million', () => {
    const asked: number[] = [];
    makeCode((max) => {
      asked.push(max);
      return 0;
    });
    expect(asked).toEqual([1_000_000]);
  });
});

describe('deriveOtpKeys', () => {
  it('gives two different 32-byte keys from one pepper', () => {
    expect(keys.codeKey).toHaveLength(32);
    expect(keys.subjectKey).toHaveLength(32);
    expect(keys.codeKey.equals(keys.subjectKey)).toBe(false);
  });
});

describe('hashCode', () => {
  const hash = hashCode(keys, email, '004217');

  it('is 64 hex characters, the shape the email_otp CHECK accepts', () => {
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is the same for the same email and code', () => {
    expect(hashCode(keys, email, '004217')).toBe(hash);
  });

  // Tied to the email: a hash copied to another row (or a stolen table) is not a code for anyone
  it.each([
    ['another code', keys, email, '004218'],
    ['another email', keys, 'other@aiub.edu', '004217'],
    ['another pepper', deriveOtpKeys('cd'.repeat(32)), email, '004217'],
  ])('changes with %s', (_, otherKeys, otherEmail, code) => {
    expect(hashCode(otherKeys, otherEmail, code)).not.toBe(hash);
  });

  it('never contains the code', () => {
    expect(hash).not.toContain('004217');
  });
});

describe('hashSubject', () => {
  it('is 64 hex characters and stable', () => {
    expect(hashSubject(keys, 'ip', '127.0.0.1')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSubject(keys, 'ip', '127.0.0.1')).toBe(hashSubject(keys, 'ip', '127.0.0.1'));
  });

  // Separate keys: an index hash can never be offered as a code hash
  it('differs from a code hash of the same text', () => {
    // Not a real kind: it makes both functions hash exactly the same text
    const sameText = hashSubject(keys, 'otp' as SubjectKind, `${email}:004217`);
    expect(sameText).not.toBe(hashCode(keys, email, '004217'));
  });
});

describe('hashIp', () => {
  const same = (a: string, b: string) => hashIp(keys, a) === hashIp(keys, b);

  it.each([
    ['one IPv6 network', '2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff'],
    ['two spellings of one address', '2001:0DB8:1:2:0:0:0:1', '2001:db8:1:2::1'],
    ['zeros left out inside the network part', '2001:db8::5:6:7:8', '2001:db8:0:0:1:1:1:1'],
    ['IPv4, seen by a server on IPv6', '::ffff:203.0.113.7', '203.0.113.7'],
  ])('counts %s as one caller', (_, a, b) => {
    expect(same(a, b)).toBe(true);
  });

  it.each([
    ['two IPv6 networks', '2001:db8:1:2::1', '2001:db8:1:3::1'],
    ['two IPv4 addresses', '203.0.113.7', '203.0.113.8'],
    ['two mapped IPv4 addresses', '::ffff:203.0.113.7', '::ffff:203.0.113.8'],
  ])('keeps %s apart', (_, a, b) => {
    expect(same(a, b)).toBe(false);
  });

  // X-Forwarded-For is text: a limit must not turn a strange value into a 500
  it.each(['', 'unknown', 'fe80::1%en0'])('accepts %o without throwing', (ip) => {
    expect(hashIp(keys, ip)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('sameHash', () => {
  const hash = hashCode(keys, email, '123456');

  it('accepts the same hash', () => {
    expect(sameHash(hash, hashCode(keys, email, '123456'))).toBe(true);
  });

  it('rejects a near miss', () => {
    const last = hash.at(-1) === '0' ? '1' : '0';
    expect(sameHash(hash, `${hash.slice(0, -1)}${last}`)).toBe(false);
  });

  // timingSafeEqual throws on different lengths; a bad stored value must be a plain "no"
  it.each(['', 'abc', `${hash}00`])('rejects %o without throwing', (other) => {
    expect(sameHash(hash, other)).toBe(false);
  });
});
