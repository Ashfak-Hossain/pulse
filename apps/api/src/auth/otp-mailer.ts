import { Logger } from '@nestjs/common';

/** Sends a sign-in code: by email (SmtpOtpMailer), or to the log when no mail server is set. */
export type OtpMailer = {
  send(email: string, code: string): Promise<void>;
};

export const OTP_MAILER = Symbol('OTP_MAILER');

/** Development and tests only: production does not boot without a mail server. */
export class LogOtpMailer implements OtpMailer {
  private readonly logger = new Logger('OtpMailer');

  send(email: string, code: string): Promise<void> {
    this.logger.log(`Sign-in code for ${email}: ${code}`);
    return Promise.resolve();
  }
}
