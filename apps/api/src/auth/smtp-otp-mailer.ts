import type { OnApplicationShutdown } from '@nestjs/common';
import type { SmtpSender, SmtpSettings } from '@pulse/mail';
import { CODE_TTL_SEC } from './otp-code.js';
import type { EmailedCodePurpose, OtpMailer } from './otp-mailer.js';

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

const IF_NOT_YOU_IGNORE = 'If it was not you, ignore this email.';

// No code in the subject: a locked phone shows it to anyone nearby
const TEXTS = {
  register: {
    subject: 'Confirm your email for Pulse',
    reason: 'Someone asked to create a Pulse account with this email address.',
    notYou: IF_NOT_YOU_IGNORE,
  },
  reset: {
    subject: 'Reset your Pulse password',
    reason: 'Someone asked for a new password for your Pulse account.',
    notYou: IF_NOT_YOU_IGNORE,
  },
  // Only someone who is signed in can ask for this one, so here "ignore it" would be wrong
  authenticator: {
    subject: 'Add an authenticator app to Pulse',
    reason: 'Someone who is signed in to your Pulse account wants to add an authenticator app.',
    notYou:
      'If it was not you, someone else is in your account. Choose a new password now: "Forgot password" on the sign-in page also signs them out.',
  },
} as const satisfies Record<
  EmailedCodePurpose,
  { subject: string; reason: string; notYou: string }
>;

/** Emails the code. A failed send rejects, and OtpService turns that into a 503. */
export class SmtpOtpMailer implements OtpMailer, OnApplicationShutdown {
  constructor(private readonly sender: SmtpSender) {}

  send(email: string, code: string, purpose: EmailedCodePurpose): Promise<void> {
    const { subject, reason, notYou } = TEXTS[purpose];
    return this.sender.send({
      to: email,
      subject,
      text: [
        reason,
        `If it was you, enter this code within ${CODE_TTL_SEC / 60} minutes:`,
        '',
        code,
        '',
        `${notYou} Never share the code with anyone.`,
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
        IF_NOT_YOU_IGNORE,
        '',
      ].join('\n'),
    });
  }

  onApplicationShutdown(): void {
    this.sender.close();
  }
}
