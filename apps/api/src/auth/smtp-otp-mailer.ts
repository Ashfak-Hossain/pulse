import type { OnApplicationShutdown } from '@nestjs/common';
import type { SmtpSender, SmtpSettings } from '@pulse/mail';
import { CODE_TTL_SEC } from './otp-code.js';
import type { OtpMailer } from './otp-mailer.js';

// Someone is looking at the sign-in page while this runs, so a send gets 10 seconds in all. Pooled:
// before a class many people sign in at once, and each new connection is a TLS handshake. The
// socket timeout also closes idle connections, so it is the minute the pool keeps one ready
export const OTP_SMTP: SmtpSettings = {
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 60_000,
  sendTimeout: 10_000,
  pool: true,
};

/** Emails the sign-in code. A failed send rejects, and OtpService turns that into a 503. */
export class SmtpOtpMailer implements OtpMailer, OnApplicationShutdown {
  constructor(private readonly sender: SmtpSender) {}

  send(email: string, code: string): Promise<void> {
    return this.sender.send({
      to: email,
      // No code here: a locked phone shows the subject to anyone nearby
      subject: 'Your Pulse sign-in code',
      text: [
        'Someone asked to sign in to Pulse with this email address.',
        `If it was you, enter this code within ${CODE_TTL_SEC / 60} minutes:`,
        '',
        code,
        '',
        'If it was not you, ignore this email. Never share the code with anyone.',
        '',
      ].join('\n'),
    });
  }

  onApplicationShutdown(): void {
    this.sender.close();
  }
}
