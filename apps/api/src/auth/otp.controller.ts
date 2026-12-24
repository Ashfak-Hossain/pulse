import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
  otpRequestBodySchema,
  type OtpRequestAccepted,
  type OtpRequestBody,
} from '@pulse/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { Public } from './auth.guard.js';
import { callerOf } from './caller.js';
import { OtpService } from './otp.service.js';

// Public: register and reset need a code before there is a session
@Public()
@Controller('auth/otp')
export class OtpController {
  constructor(private readonly otp: OtpService) {}

  // 202: accepted, and the code arrives by email
  @Post('request')
  @HttpCode(202)
  request(
    @Body(new ZodValidationPipe(otpRequestBodySchema)) body: OtpRequestBody,
    @Req() req: Request,
  ): Promise<OtpRequestAccepted> {
    return this.otp.request(body.email, body.purpose, callerOf(req));
  }
}
