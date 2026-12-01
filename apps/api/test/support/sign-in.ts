import type { INestApplication } from '@nestjs/common';
import { otpVerifyResultSchema } from '@pulse/contracts';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { OtpMailer } from '../../src/auth/otp-mailer.js';

/** A signed-in browser: the user, and the two cookies as `name=value` request headers. */
export type Device = { userId: string; access: string; refresh: string; setCookie: string[] };

/** An OtpMailer that keeps every code, so a test can sign in the way a person would. */
export function recordingMailer(): OtpMailer & { codeFor(email: string): string } {
  const sent: { email: string; code: string }[] = [];
  return {
    send: (email, code) => {
      sent.push({ email, code });
      return Promise.resolve();
    },
    codeFor: (email) => sent.filter((mail) => mail.email === email).at(-1)?.code ?? '',
  };
}

/** Signs in over HTTP with an emailed code (first sign-in also creates the account). */
export async function signIn(
  app: INestApplication<App>,
  mailer: ReturnType<typeof recordingMailer>,
  origin: string,
  email: string,
): Promise<Device> {
  const http = () => request(app.getHttpServer());
  await http().post('/auth/otp/request').set('Origin', origin).send({ email }).expect(202);
  const res = await http()
    .post('/auth/otp/verify')
    .set('Origin', origin)
    .send({ email, code: mailer.codeFor(email) })
    .expect(200);
  const setCookie = [res.headers['set-cookie'] ?? []].flat();
  return {
    userId: otpVerifyResultSchema.parse(res.body).user.id,
    access: cookieValue(setCookie, 'pulse_at'),
    refresh: cookieValue(setCookie, 'pulse_rt'),
    setCookie,
  };
}

/** `name=value` of one Set-Cookie line, ready to send back as a Cookie header. */
export function cookieValue(setCookie: string[], name: string): string {
  return setCookie.find((line) => line.startsWith(`${name}=`))?.split(';')[0] ?? '';
}
