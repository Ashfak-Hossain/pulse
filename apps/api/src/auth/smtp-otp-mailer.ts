import type { OnApplicationShutdown } from '@nestjs/common';
import type { CodePurpose } from '@pulse/contracts';
import type { SmtpSender, SmtpSettings } from '@pulse/mail';
import { CODE_TTL_SEC } from './otp-code.js';
import type { OtpMailer } from './otp-mailer.js';

// Someone is looking at the page while this runs, so a send gets 10 seconds in all. Pooled:
// before a class many people sign in at once, and each new connection is a TLS handshake. The
// socket timeout also closes idle connections, so it is the minute the pool keeps one ready
export const OTP_SMTP: SmtpSettings = {
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 60_000,
  sendTimeout: 10_000,
  pool: true,
};

// No code in the subject: a locked phone shows it to anyone nearby
const TEXTS = {
  sign_in: {
    subject: 'Your Pulse sign-in code',
    reason: 'Someone asked to sign in to Pulse with this email address.',
  },
  register: {
    subject: 'Confirm your email for Pulse',
    reason: 'Someone asked to create a Pulse account with this email address.',
  },
  reset: {
    subject: 'Reset your Pulse password',
    reason: 'Someone asked for a new password for your Pulse account.',
  },
} as const satisfies Record<CodePurpose, { subject: string; reason: string }>;

/** Emails the code. A failed send rejects, and OtpService turns that into a 503. */
export class SmtpOtpMailer implements OtpMailer, OnApplicationShutdown {
  constructor(private readonly sender: SmtpSender) {}

  send(email: string, code: string, purpose: CodePurpose): Promise<void> {
    const { subject, reason } = TEXTS[purpose];
    return this.sender.send({
      to: email,
      subject,
      text: [
        reason,
        `If it was you, enter this code within ${CODE_TTL_SEC / 60} minutes:`,
        '',
        code,
        '',
        'If it was not you, ignore this email. Never share the code with anyone.',
        '',
      ].join('\n'),
    });
  }

  sendNoAccount(email: string): Promise<void> {
    return this.sender.send({
      to: email,
      subject: TEXTS.reset.subject,
      text: [
        'Someone asked for a new password for Pulse with this email address,',
        'but there is no Pulse account for it.',
        '',
        'If it was you, create an account, or try the address you signed up with.',
        'If it was not you, ignore this email.',
        '',
      ].join('\n'),
    });
  }

  onApplicationShutdown(): void {
    this.sender.close();
  }
}
