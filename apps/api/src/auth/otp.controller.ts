import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  otpRequestBodySchema,
  type OtpRequestAccepted,
  type OtpRequestBody,
  otpVerifyBodySchema,
  type OtpVerifyBody,
  type OtpVerifyResult,
} from '@pulse/contracts';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthCookies, readAuthCookies } from './auth-cookies.js';
import { Public } from './auth.guard.js';
import { callerOf } from './caller.js';
import { OtpService } from './otp.service.js';
import { SessionService } from './session.service.js';

// HTTP only: validate, say who is calling (for the rate limits), end this browser's old
// session, set the session cookies.
// Public: signing in cannot need a session
@Public()
@Controller('auth/otp')
export class OtpController {
  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookies,
  ) {}

  // 202: accepted, and the code arrives by the mailer channel
  @Post('request')
  @HttpCode(202)
  request(
    @Body(new ZodValidationPipe(otpRequestBodySchema)) body: OtpRequestBody,
    @Req() req: Request,
  ): Promise<OtpRequestAccepted> {
    return this.otp.request(body.email, body.purpose, callerOf(req));
  }

  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body(new ZodValidationPipe(otpVerifyBodySchema)) body: OtpVerifyBody,
    @Req() req: Request,
    // passthrough: Nest still sends the returned body; this only adds the cookies
    @Res({ passthrough: true }) res: Response,
  ): Promise<OtpVerifyResult> {
    const signedIn = await this.otp.verify(body, callerOf(req));
    await this.sessions.endReplaced(readAuthCookies(req));
    this.cookies.set(res, signedIn.tokens);
    return signedIn.body;
  }
}
