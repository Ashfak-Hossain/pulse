import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  type AuthenticatorProofBody,
  authenticatorProofBodySchema,
  type AuthenticatorSetup,
  type AuthenticatorSetupBody,
  authenticatorSetupBodySchema,
  type AuthenticatorStatus,
  type OtpRequestAccepted,
  type RecoveryCodes,
  type TurnOnAuthenticatorBody,
  turnOnAuthenticatorBodySchema,
} from '@pulse/contracts';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthCookies } from './auth-cookies.js';
import { CurrentUser } from './auth.guard.js';
import { AuthenticatorService } from './authenticator.service.js';
import { callerOf } from './caller.js';
import { OtpService } from './otp.service.js';
import type { SignedInUser } from './session.service.js';

// For people who are signed in. The code at sign-in is in password.controller.ts
@Controller('auth/authenticator')
export class AuthenticatorController {
  constructor(
    private readonly authenticators: AuthenticatorService,
    private readonly emailedCodes: OtpService,
    private readonly cookies: AuthCookies,
  ) {}

  @Get()
  status(@CurrentUser() user: SignedInUser): Promise<AuthenticatorStatus> {
    return this.authenticators.status(user);
  }

  // For the first setup. Goes to the account's own address, whoever asks
  @Post('email-code')
  @HttpCode(202)
  emailCode(@CurrentUser() user: SignedInUser, @Req() req: Request): Promise<OtpRequestAccepted> {
    return this.emailedCodes.request(user.email, 'authenticator', callerOf(req));
  }

  @Post('setup')
  @HttpCode(200)
  setup(
    @CurrentUser() user: SignedInUser,
    @Body(new ZodValidationPipe(authenticatorSetupBodySchema)) body: AuthenticatorSetupBody,
    @Req() req: Request,
  ): Promise<AuthenticatorSetup> {
    return this.authenticators.setup(user, body, callerOf(req));
  }

  @Post()
  @HttpCode(200)
  async turnOn(
    @CurrentUser() user: SignedInUser,
    @Body(new ZodValidationPipe(turnOnAuthenticatorBodySchema)) body: TurnOnAuthenticatorBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RecoveryCodes> {
    const { recoveryCodes, tokens } = await this.authenticators.turnOn(user, body, callerOf(req));
    this.cookies.set(res, tokens);
    return { recoveryCodes };
  }

  @Post('recovery-codes')
  @HttpCode(200)
  async replaceRecoveryCodes(
    @CurrentUser() user: SignedInUser,
    @Body(new ZodValidationPipe(authenticatorProofBodySchema)) body: AuthenticatorProofBody,
  ): Promise<RecoveryCodes> {
    return { recoveryCodes: await this.authenticators.replaceRecoveryCodes(user, body) };
  }

  @Post('turn-off')
  @HttpCode(204)
  turnOff(
    @CurrentUser() user: SignedInUser,
    @Body(new ZodValidationPipe(authenticatorProofBodySchema)) body: AuthenticatorProofBody,
  ): Promise<void> {
    return this.authenticators.turnOff(user, body);
  }
}
