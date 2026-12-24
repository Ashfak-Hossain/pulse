import type { INestApplication } from '@nestjs/common';
import { type CodePurpose, otpRequestAcceptedSchema, signedInResultSchema } from '@pulse/contracts';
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

const PASSWORD = 'tea-boat-lamp-river';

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
): Promise<Device> {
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
    userId: signedInResultSchema.parse(res.body).user.id,
    access: cookieValue(setCookie, 'pulse_at'),
    refresh: cookieValue(setCookie, 'pulse_rt'),
    setCookie,
  };
}

/** `name=value` of one Set-Cookie line, ready to send back as a Cookie header. */
export function cookieValue(setCookie: string[], name: string): string {
  return setCookie.find((line) => line.startsWith(`${name}=`))?.split(';')[0] ?? '';
}
