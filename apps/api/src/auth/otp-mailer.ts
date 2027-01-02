import { Logger } from '@nestjs/common';
import type { CodePurpose } from '@pulse/contracts';

/**
 * Every purpose of an emailed code. 'authenticator' is not in CodePurpose, because the public
 * POST /auth/otp/request accepts those.
 */
export type EmailedCodePurpose = CodePurpose | 'authenticator';

/** Sends a 6-digit code: by email (SmtpOtpMailer), or to the log when no mail server is set. */
export type OtpMailer = {
  send(email: string, code: string, purpose: EmailedCodePurpose): Promise<void>;
  /** Instead of a reset code, when the address has no account. */
  sendNoAccount(email: string): Promise<void>;
};

export const OTP_MAILER = Symbol('OTP_MAILER');

/** Development and tests only: production does not boot without a mail server. */
export class LogOtpMailer implements OtpMailer {
  private readonly logger = new Logger('OtpMailer');

  send(email: string, code: string, purpose: EmailedCodePurpose): Promise<void> {
    this.logger.log(`Code for ${email} (${purpose}): ${code}`);
    return Promise.resolve();
  }

  sendNoAccount(email: string): Promise<void> {
    this.logger.log(`No account to reset for ${email}`);
    return Promise.resolve();
  }
}
