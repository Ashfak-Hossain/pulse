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
  const config = { get: (key: keyof Env) => env[key] };
  return new AuthCookies(config as unknown as ConfigService<Env, true>);
}

describe('AuthCookies', () => {
  const tokens = { accessToken: 'a', refreshToken: 'r' };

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
});
