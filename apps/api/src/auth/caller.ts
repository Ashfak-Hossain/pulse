import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { hashSubject, type OtpKeys, sameHash } from './otp-code.js';

export const BROWSER_COOKIE = 'pulse_browser';
export const BROWSER_MARK_TTL_MS = 180 * 24 * 60 * 60 * 1000;

/** Who sends a request that needs no session: what the limits count, and what a session stores. */
export type Caller = {
  ip: string;
  userAgent: string | undefined;
  /** The pulse_browser cookie as sent. Only knownBrowser says whether it means anything. */
  browserMark: string | undefined;
};

export function callerOf(req: Request): Caller {
  const cookies: Record<string, unknown> = req.cookies ?? {};
  const mark = cookies[BROWSER_COOKIE];
  return {
    ip: req.ip ?? '',
    userAgent: req.get('user-agent'),
    browserMark: typeof mark === 'string' ? mark : undefined,
  };
}

/**
 * The cookie value for a browser that has just signed in to this address. It gets limits of its own
 * from then on, so nobody who only knows the address can keep its owner out. It signs nobody in.
 */
export function makeBrowserMark(keys: OtpKeys, email: string): string {
  const id = randomUUID();
  const madeAt = String(Date.now());
  return `${id}.${madeAt}.${signature(keys, email, id, madeAt)}`;
}

/** The browser's id if it has signed in to this address in the last 180 days. */
export function knownBrowser(keys: OtpKeys, email: string, caller: Caller): string | undefined {
  const [id = '', madeAt = '', signed = ''] = caller.browserMark?.split('.') ?? [];
  if (!sameHash(signed, signature(keys, email, id, madeAt))) return undefined;
  // Checked here too: a copied cookie does not go away by itself
  return Date.now() - Number(madeAt) < BROWSER_MARK_TTL_MS ? id : undefined;
}

// The address is only in the signature: the cookie does not show who signed in here
function signature(keys: OtpKeys, email: string, id: string, madeAt: string): string {
  return hashSubject(keys, 'browser', `${email} ${id} ${madeAt}`);
}
