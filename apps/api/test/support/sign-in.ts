import type { INestApplication } from '@nestjs/common';
import {
  authenticatorSetupSchema,
  type CodePurpose,
  otpRequestAcceptedSchema,
  recoveryCodesSchema,
  signedInResultSchema,
} from '@pulse/contracts';
import { TOTP } from 'otpauth';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { OtpMailer } from '../../src/auth/otp-mailer.js';
import type { RateLimiter } from '../../src/auth/rate-limiter.js';

/** A signed-in browser: the user, and the two cookies as `name=value` request headers. */
export type Device = { userId: string; access: string; refresh: string; setCookie: string[] };

/** For tests that sign in often and are not about limits. */
export const noLimits: Pick<RateLimiter, 'hit' | 'hitAll' | 'giveBack'> = {
  hit: () => Promise.resolve(),
  hitAll: () => Promise.resolve([]),
  giveBack: () => Promise.resolve(),
};

/** An OtpMailer that keeps every email, so a test can use a code the way a person would. */
export function recordingMailer(): OtpMailer & {
  sent: { email: string; code: string }[];
  toldNoAccount: string[];
  codeFor(email: string): string;
} {
  const sent: { email: string; code: string }[] = [];
  const toldNoAccount: string[] = [];
  return {
    sent,
    toldNoAccount,
    send: (email, code) => {
      sent.push({ email, code });
      return Promise.resolve();
    },
    sendNoAccount: (email) => {
      toldNoAccount.push(email);
      return Promise.resolve();
    },
    codeFor: (email) => sent.filter((mail) => mail.email === email).at(-1)?.code ?? '',
  };
}

type RecordingMailer = ReturnType<typeof recordingMailer>;

/** Asks for a code over HTTP: what the browser gets back, plus the code from the email. */
export async function requestCode(
  app: INestApplication<App>,
  mailer: RecordingMailer,
  origin: string,
  email: string,
  purpose: CodePurpose,
): Promise<{ email: string; requestId: string; code: string }> {
  const res = await request(app.getHttpServer())
    .post('/auth/otp/request')
    .set('Origin', origin)
    .send({ email, purpose })
    .expect(202);
  const { requestId } = otpRequestAcceptedSchema.parse(res.body);
  return { email, requestId, code: mailer.codeFor(email) };
}

/** The password of everyone who signs in with signIn(). */
export const PASSWORD = 'tea-boat-lamp-river';

/**
 * Signs in over HTTP. Someone new registers first, and an account without a password (an appointed
 * admin) sets one with a reset code, as those people would.
 */
export async function signIn(
  app: INestApplication<App>,
  mailer: RecordingMailer,
  origin: string,
  email: string,
  headers: Record<string, string> = {},
): Promise<Device & { email: string }> {
  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set({ Origin: origin, ...headers })
      .send({ email, password: PASSWORD, ...body });

  let res = await post('/auth/sign-in', {});
  if (res.status === 400) {
    const { requestId, code } = await requestCode(app, mailer, origin, email, 'register');
    const name = { firstName: 'Nusrat', lastName: 'Jahan' };
    res = await post('/auth/register', { requestId, code, ...name });
  }
  if (res.status === 409) {
    const { requestId, code } = await requestCode(app, mailer, origin, email, 'reset');
    res = await post('/auth/password/reset', { requestId, code });
  }
  const setCookie = [res.headers['set-cookie'] ?? []].flat();
  return {
    email,
    userId: signedInResultSchema.parse(res.body).user.id,
    access: cookieValue(setCookie, 'pulse_at'),
    refresh: cookieValue(setCookie, 'pulse_rt'),
    setCookie,
  };
}

/**
 * What the authenticator app shows. A code works once, so a test that needs a second one at once
 * asks for the next step: the API accepts a phone clock that is one step ahead.
 */
export function appCode(secret: string, stepsAhead = 0): string {
  return new TOTP({ secret }).generate({ timestamp: Date.now() + stepsAhead * 30_000 });
}

/** The emailed code that the first setup of an authenticator needs, as its request body wants it. */
export async function setupEmailCode(
  app: INestApplication<App>,
  mailer: RecordingMailer,
  origin: string,
  device: { email: string; access: string },
): Promise<{ requestId: string; code: string }> {
  const res = await request(app.getHttpServer())
    .post('/auth/authenticator/email-code')
    .set({ Origin: origin, Cookie: device.access })
    .expect(202);
  const { requestId } = otpRequestAcceptedSchema.parse(res.body);
  return { requestId, code: mailer.codeFor(device.email) };
}

/** Turns an authenticator on over HTTP, as an admin must before any admin route. */
export async function turnOnAuthenticator(
  app: INestApplication<App>,
  mailer: RecordingMailer,
  origin: string,
  device: Device & { email: string },
): Promise<Device & { secret: string; recoveryCodes: string[] }> {
  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set({ Origin: origin, Cookie: device.access })
      .send(body)
      .expect(200);

  const emailCode = await setupEmailCode(app, mailer, origin, device);
  const setup = await post('/auth/authenticator/setup', { password: PASSWORD, emailCode });
  const { setupToken, secret } = authenticatorSetupSchema.parse(setup.body);
  const res = await post('/auth/authenticator', { setupToken, code: appCode(secret) });
  const setCookie = [res.headers['set-cookie'] ?? []].flat();
  return {
    userId: device.userId,
    access: cookieValue(setCookie, 'pulse_at'),
    refresh: cookieValue(setCookie, 'pulse_rt'),
    setCookie,
    secret,
    recoveryCodes: recoveryCodesSchema.parse(res.body).recoveryCodes,
  };
}

/** `name=value` of one Set-Cookie line, ready to send back as a Cookie header. */
export function cookieValue(setCookie: string[], name: string): string {
  return setCookie.find((line) => line.startsWith(`${name}=`))?.split(';')[0] ?? '';
}
