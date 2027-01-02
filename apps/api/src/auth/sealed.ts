import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { z } from 'zod';

// AES-256-GCM: nobody can read the text, and nobody can change it without us noticing
const CIPHER = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
// Names the cipher and the key, so either can change later while old rows still open
const VERSION = 'v1.';

/**
 * Encrypts a text for one place. The same context must be given to open it, so a sealed text
 * copied to another user's row, or used for another purpose, does not open. That only holds when
 * the context names the user, like `secret:<userId>`.
 */
export function seal(key: Buffer, context: string, text: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(CIPHER, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return VERSION + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

/** The text, or undefined when it was changed, or sealed for another context or with another key. */
export function unseal(key: Buffer, context: string, sealed: string): string | undefined {
  if (!sealed.startsWith(VERSION)) return undefined;
  const bytes = Buffer.from(sealed.slice(VERSION.length), 'base64url');
  const textStart = NONCE_BYTES + TAG_BYTES;
  if (bytes.length < textStart) return undefined;

  const nonce = bytes.subarray(0, NONCE_BYTES);
  const decipher = createDecipheriv(CIPHER, key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(NONCE_BYTES, textStart));
  try {
    return decipher.update(bytes.subarray(textStart), undefined, 'utf8') + decipher.final('utf8');
  } catch {
    return undefined;
  }
}

/** Something a browser holds for us between two requests, unreadable and with an end. */
export function sealToken(
  key: Buffer,
  purpose: string,
  content: object,
  ttlSec: number,
  now = new Date(),
): string {
  const endsAt = now.getTime() + ttlSec * 1000;
  return seal(key, `token:${purpose}`, JSON.stringify({ endsAt, content }));
}

/**
 * What sealToken was given, or undefined for a token that is over or not ours, or whose content no
 * longer fits the schema: one sealed just before a deploy that changed it.
 */
export function openToken<Content>(
  key: Buffer,
  purpose: string,
  token: string,
  schema: z.ZodType<Content>,
  now = new Date(),
): Content | undefined {
  const text = unseal(key, `token:${purpose}`, token);
  if (text === undefined) return undefined;
  const { endsAt, content } = JSON.parse(text) as { endsAt: number; content: unknown };
  return now.getTime() < endsAt ? schema.safeParse(content).data : undefined;
}
