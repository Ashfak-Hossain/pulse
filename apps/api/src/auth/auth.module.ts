import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { createSmtpSender } from '@pulse/mail';
import { CampusModule } from '../campus/campus.module.js';
import type { Env } from '../config/env.js';
import { AuthCookies } from './auth-cookies.js';
import { AuthGuard } from './auth.guard.js';
import { AuthenticatorController } from './authenticator.controller.js';
import { AuthenticatorService } from './authenticator.service.js';
import { OtpController } from './otp.controller.js';
import { LogOtpMailer, OTP_MAILER, type OtpMailer } from './otp-mailer.js';
import { OtpService } from './otp.service.js';
import { PasswordController } from './password.controller.js';
import { PasswordService } from './password.service.js';
import { RateLimiter } from './rate-limiter.js';
import { SessionController } from './session.controller.js';
import { SessionService } from './session.service.js';
import { OTP_SMTP, SmtpOtpMailer } from './smtp-otp-mailer.js';

@Module({
  imports: [CampusModule],
  controllers: [OtpController, PasswordController, AuthenticatorController, SessionController],
  providers: [
    OtpService,
    PasswordService,
    AuthenticatorService,
    SessionService,
    AuthCookies,
    {
      provide: RateLimiter,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new RateLimiter(config.get('REDIS_URL', { infer: true })),
    },
    {
      provide: OTP_MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): OtpMailer => {
        const url = config.get('SMTP_URL', { infer: true });
        const from = config.get('MAIL_FROM', { infer: true });
        // Env validation never lets production reach the log mailer
        if (!url || !from) return new LogOtpMailer();
        return new SmtpOtpMailer(createSmtpSender(url, from, OTP_SMTP));
      },
    },
    // Global: every route in the app needs a session unless it is @Public()
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AuthModule {}
