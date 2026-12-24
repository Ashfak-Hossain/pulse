import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../config/env.js';
import { ACCESS_TOKEN_TTL_SEC } from './auth-tokens.js';
import { BROWSER_COOKIE, BROWSER_MARK_TTL_MS, makeBrowserMark } from './caller.js';
import { deriveOtpKeys, type OtpKeys } from './otp-code.js';
import type { SessionTokens } from './session.service.js';

export const ACCESS_COOKIE = 'pulse_at';
export const REFRESH_COOKIE = 'pulse_rt';

/** The sign-in cookies this request carries, each only if it is a string. */
export function readAuthCookies(req: Request): Partial<SessionTokens> {
  const cookies: Record<string, unknown> = req.cookies ?? {};
  const access = cookies[ACCESS_COOKIE];
  const refresh = cookies[REFRESH_COOKIE];
  return {
    accessToken: typeof access === 'string' ? access : undefined,
    refreshToken: typeof refresh === 'string' ? refresh : undefined,
  };
}

/**
 * Sets and clears the sign-in cookies, and remembers a browser. Page scripts can never read them
 * (httpOnly).
 */
@Injectable()
export class AuthCookies {
  private readonly access: CookieOptions;
  private readonly refresh: CookieOptions;
  private readonly keys: OtpKeys;

  constructor(config: ConfigService<Env, true>) {
    const secure = config.get('NODE_ENV', { infer: true }) !== 'development';
    // The browser only sends the refresh cookie to the path it was set for, so it must be the
    // path the browser calls (/api/auth behind the proxy), not the path the API sees
    const refreshPath = config.get('REFRESH_COOKIE_PATH', { infer: true });

    this.access = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
    this.refresh = { httpOnly: true, secure, sameSite: 'strict', path: refreshPath };
    this.keys = deriveOtpKeys(config.get('OTP_PEPPER', { infer: true }));
  }

  set(res: Response, tokens: SessionTokens): void {
    res.cookie(ACCESS_COOKIE, tokens.accessToken, {
      ...this.access,
      maxAge: ACCESS_TOKEN_TTL_SEC * 1000,
    });

    // Ends with the sign-in itself (12 hours for an admin), so the browser drops a dead cookie
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      ...this.refresh,
      maxAge: Math.max(0, tokens.expiresAt.getTime() - Date.now()),
    });
  }

  /**
   * After register, sign-in or reset, but not after a code sign-in, which is going away (ADR 0015).
   * Signing out keeps it: that is when it is needed.
   */
  rememberBrowser(res: Response, email: string): void {
    // The refresh cookie's rules fit: only the /auth calls read it
    res.cookie(BROWSER_COOKIE, makeBrowserMark(this.keys, email), {
      ...this.refresh,
      maxAge: BROWSER_MARK_TTL_MS,
    });
  }

  clear(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, this.access);
    res.clearCookie(REFRESH_COOKIE, this.refresh);
  }
}
