import { Body, Controller, Headers, HttpCode, Ip, Post, Req, Res } from '@nestjs/common';
import {
  registerBodySchema,
  type RegisterBody,
  signInBodySchema,
  type SignedInResult,
  type SignInBody,
} from '@pulse/contracts';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthCookies, readAuthCookies } from './auth-cookies.js';
import { Public } from './auth.guard.js';
import { PasswordService, type SignedIn } from './password.service.js';
import { SessionService } from './session.service.js';

// Both answer 400 for wrong details, not 401: to our clients 401 means "your session has ended"
@Public()
@Controller('auth')
export class PasswordController {
  constructor(
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookies,
  ) {}

  @Post('register')
  async register(
    @Body(new ZodValidationPipe(registerBodySchema)) body: RegisterBody,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInResult> {
    return this.replaceSession(req, res, await this.passwords.register(body, ip, userAgent));
  }

  @Post('sign-in')
  @HttpCode(200)
  async signIn(
    @Body(new ZodValidationPipe(signInBodySchema)) body: SignInBody,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInResult> {
    return this.replaceSession(req, res, await this.passwords.signIn(body, ip, userAgent));
  }

  private async replaceSession(
    req: Request,
    res: Response,
    signedIn: SignedIn,
  ): Promise<SignedInResult> {
    await this.sessions.endReplaced(readAuthCookies(req));
    this.cookies.set(res, signedIn.tokens);
    return { user: signedIn.user };
  }
}
