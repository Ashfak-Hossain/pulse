import { createHmac, hkdfSync, randomInt } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';

// What every authenticator app assumes (RFC 6238). Some apps ignore other values without a word
const CODE_SETTINGS = { algorithm: 'SHA1', digits: 6, period: 30 } as const;
// One step early or late: a phone clock is often some seconds off, and typing takes time
const STEPS_OFF = 1;
const SECRET_BYTES = 20;

const RECOVERY_CODES = 10;
// 12 characters of 5 bits each: far too many to guess, so a fast hash is enough
const RECOVERY_CODE_GROUPS = 3;
const GROUP_LENGTH = 4;
// Without i, l, o and u: they are misread as 1, 0 and v when copied from paper
const RECOVERY_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** Two keys from one AUTHENTICATOR_KEY: one to seal secrets and tokens, one to hash recovery codes. */
export type AuthenticatorKeys = { readonly sealKey: Buffer; readonly recoveryKey: Buffer };

export function deriveAuthenticatorKeys(authenticatorKey: string): AuthenticatorKeys {
  const derive = (label: string) =>
    Buffer.from(hkdfSync('sha256', authenticatorKey, '', `pulse-authenticator:${label}`, 32));
  return { sealKey: derive('seal'), recoveryKey: derive('recovery') };
}

/** The secret that Pulse and the app share, in base32 as apps want it. */
export function makeSecret(): string {
  return new Secret({ size: SECRET_BYTES }).base32;
}

/** What the QR code holds. The email tells people which account it is, next to other codes. */
export function authenticatorUri(secret: string, email: string): string {
  return new TOTP({ ...CODE_SETTINGS, secret, issuer: 'Pulse', label: email }).toString();
}

/**
 * The 30-second step a code belongs to, or undefined for a wrong one. Save the step and pass it as
 * lastUsedStep next time: a code that was used, or an older one, is then wrong too, so someone who
 * watched it being typed cannot use it. Pass 0 when no code was used yet.
 */
export function checkAppCode(
  secret: string,
  code: string,
  lastUsedStep: number,
  now = new Date(),
): number | undefined {
  const timestamp = now.getTime();
  const stepsAway = TOTP.validate({
    ...CODE_SETTINGS,
    secret: Secret.fromBase32(secret),
    token: code,
    timestamp,
    window: STEPS_OFF,
    afterCounter: lastUsedStep,
  });
  if (stepsAway === null) return undefined;
  return TOTP.counter({ period: CODE_SETTINGS.period, timestamp }) + stepsAway;
}

/** Codes for the day the phone is gone, like k7mq-2xhp-9fwa. Each works once. */
export function makeRecoveryCodes(): string[] {
  const group = () =>
    Array.from({ length: GROUP_LENGTH }, () =>
      RECOVERY_ALPHABET.charAt(randomInt(RECOVERY_ALPHABET.length)),
    ).join('');
  return Array.from({ length: RECOVERY_CODES }, () =>
    Array.from({ length: RECOVERY_CODE_GROUPS }, group).join('-'),
  );
}

/** The stored form. The user is part of it, so a hash copied to another row matches nothing. */
export function hashRecoveryCode(recoveryKey: Buffer, userId: string, code: string): string {
  // The alphabet has no o, i or l, so whoever types one misread a 0 or a 1
  const normalized = code
    .toLowerCase()
    .replace(/[\s-]/g, '')
    .replace(/o/g, '0')
    .replace(/[il]/g, '1');
  return createHmac('sha256', recoveryKey).update(`${userId}:${normalized}`).digest('hex');
}
