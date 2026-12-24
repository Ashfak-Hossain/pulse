import type { ConfigService } from '@nestjs/config';
import type { CookieOptions, Response } from 'express';
import type { Env } from '../config/env.js';
import { AuthCookies } from './auth-cookies.js';

// Records every cookie the class sets or clears, by name
function recordingResponse() {
  const options = new Map<string, CookieOptions>();
  const res = {
    cookie: (name: string, _value: string, opts: CookieOptions) => options.set(name, opts),
    clearCookie: (name: string, opts: CookieOptions) => options.set(`clear ${name}`, opts),
  };
  return { res: res as unknown as Response, options };
}

function cookiesFor(env: Partial<Env>): AuthCookies {
  const all = { OTP_PEPPER: 'a'.repeat(64), ...env };
  const config = { get: (key: keyof Env) => all[key] };
  return new AuthCookies(config as unknown as ConfigService<Env, true>);
}

describe('AuthCookies', () => {
  const HOUR_MS = 60 * 60_000;
  const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: new Date(Date.now() + HOUR_MS) };

  it('scopes the refresh cookie to REFRESH_COOKIE_PATH when setting and when clearing', () => {
    const cookies = cookiesFor({ NODE_ENV: 'test', REFRESH_COOKIE_PATH: '/api/auth' });
    const { res, options } = recordingResponse();

    cookies.set(res, tokens);
    cookies.clear(res);

    expect(options.get('pulse_rt')).toMatchObject({ path: '/api/auth', sameSite: 'strict' });
    // A clear only matches a cookie with the same path, so it must use the same one
    expect(options.get('clear pulse_rt')).toMatchObject({ path: '/api/auth' });
    expect(options.get('pulse_at')).toMatchObject({ path: '/', sameSite: 'lax' });
  });

  // An admin's sign-in ends after 12 hours; a cookie living 30 days would outlast it
  it('ends the refresh cookie when the sign-in ends, and never gives it a negative age', () => {
    const cookies = cookiesFor({ NODE_ENV: 'test', REFRESH_COOKIE_PATH: '/auth' });
    const { res, options } = recordingResponse();

    cookies.set(res, { ...tokens, expiresAt: new Date(Date.now() + 12 * HOUR_MS) });
    const maxAge = Number(options.get('pulse_rt')?.maxAge);
    expect(maxAge).toBeGreaterThan(12 * HOUR_MS - 60_000);
    expect(maxAge).toBeLessThanOrEqual(12 * HOUR_MS);

    cookies.set(res, { ...tokens, expiresAt: new Date(Date.now() - HOUR_MS) });
    expect(options.get('pulse_rt')?.maxAge).toBe(0);
  });
});
