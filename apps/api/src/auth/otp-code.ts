import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';

const HASH_ALGORITHM = 'sha256';
const HASH_BYTES = 32;
const CODE_DIGITS = 6;
const CODE_SPACE = 10 ** CODE_DIGITS; // codes are 000000..999999

/** How long a code can be used. The email tells the reader the same number. */
export const CODE_TTL_SEC = 600;

/**
 * Two keys from one OTP_PEPPER: one for code hashes, one for IP hashes, rate-limit keys and the
 * known-browser cookie (caller.ts). A new pepper forgets every known browser.
 */
export type OtpKeys = {
  readonly codeKey: Buffer;
  readonly subjectKey: Buffer;
};

/** Returns a random integer in [0, max). Tests can pass a deterministic one. */
export type PickInt = (max: number) => number;

/** The pepper's length and alphabet are checked once, by env validation at boot. */
export function deriveOtpKeys(pepper: string): OtpKeys {
  return {
    codeKey: deriveKey(pepper, 'code'),
    subjectKey: deriveKey(pepper, 'subject'),
  };
}

/** A 6-digit code, kept as text so leading zeros survive. */
export function makeCode(pick: PickInt = randomInt): string {
  return String(pick(CODE_SPACE)).padStart(CODE_DIGITS, '0');
}

/** The stored form of a code. Tied to the email, so a hash copied to another row matches nothing. */
export function hashCode(keys: OtpKeys, email: string, code: string): string {
  return hmacHex(keys.codeKey, `otp:${email}:${code}`);
}

/** What is hashed. Part of the hash, so an IP and an email never give the same one. */
export type SubjectKind = 'email' | 'ip' | 'email+ip' | 'browser';

/** Redis keys and ip_hash hold only this keyed hash, never the address or the IP itself. */
export function hashSubject(keys: OtpKeys, kind: SubjectKind, value: string): string {
  return hmacHex(keys.subjectKey, `${kind}:${value}`);
}

/** The hash of a caller's IP, for limits and ip_hash. A whole IPv6 network counts as one caller. */
export function hashIp(keys: OtpKeys, ip: string): string {
  return hashSubject(keys, 'ip', networkOf(ip));
}

// One IPv6 customer gets a /64: 2^64 addresses. Counted one by one, every request could use a new
// one and never reach a limit
function networkOf(ip: string): string {
  // An IPv4 caller, as a server listening on IPv6 sees it
  const ipv4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (ipv4) return ipv4;
  if (!isIPv6(ip)) return ip;

  // URL gives each address one spelling; the part after % names a local network card
  const [address = ''] = ip.split('%');
  const [head = '', tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::');
  const before = head.split(':').filter(Boolean);
  const after = (tail ?? '').split(':').filter(Boolean);
  // '::' stands for the zero groups that are missing from the eight
  const zeros = Array<string>(8 - before.length - after.length).fill('0');
  return `${[...before, ...zeros, ...after].slice(0, 4).join(':')}::/64`;
}

/** Compares two hex hashes in constant time. Anything that is not a full hash is no match. */
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  // Buffer.from stops at the first non-hex character, so a malformed string decodes short
  // and fails this check. It also keeps timingSafeEqual from throwing on unequal lengths.
  if (left.length !== HASH_BYTES || right.length !== HASH_BYTES) return false;
  return timingSafeEqual(left, right);
}

// One secret to manage, and a different label per key, so a hash made with one key can never
// pass for a hash made with the other
function deriveKey(pepper: string, label: string): Buffer {
  const noSalt = '';
  return Buffer.from(hkdfSync(HASH_ALGORITHM, pepper, noSalt, `pulse-otp:${label}`, HASH_BYTES));
}

function hmacHex(key: Buffer, message: string): string {
  return createHmac(HASH_ALGORITHM, key).update(message).digest('hex');
}
