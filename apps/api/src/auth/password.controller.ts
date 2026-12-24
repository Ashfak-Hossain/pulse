import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  registerBodySchema,
  type RegisterBody,
  resetPasswordBodySchema,
  type ResetPasswordBody,
  signInBodySchema,
  type SignedInResult,
  type SignInBody,
} from '@pulse/contracts';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthCookies, readAuthCookies } from './auth-cookies.js';
import { Public } from './auth.guard.js';
import { callerOf } from './caller.js';
import { PasswordService, type SignedIn } from './password.service.js';
import { SessionService } from './session.service.js';

// All answer 400 for wrong details, not 401: to our clients 401 means "your session has ended"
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
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInResult> {
    return this.replaceSession(req, res, await this.passwords.register(body, callerOf(req)));
  }

  @Post('sign-in')
  @HttpCode(200)
  async signIn(
    @Body(new ZodValidationPipe(signInBodySchema)) body: SignInBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInResult> {
    return this.replaceSession(req, res, await this.passwords.signIn(body, callerOf(req)));
  }

  // Signs in as well: the code has just proven who this is
  @Post('password/reset')
  @HttpCode(200)
  async reset(
    @Body(new ZodValidationPipe(resetPasswordBodySchema)) body: ResetPasswordBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInResult> {
    return this.replaceSession(req, res, await this.passwords.reset(body, callerOf(req)));
  }

  private async replaceSession(
    req: Request,
    res: Response,
    signedIn: SignedIn,
  ): Promise<SignedInResult> {
    await this.sessions.endReplaced(readAuthCookies(req));
    this.cookies.set(res, signedIn.tokens);
    this.cookies.rememberBrowser(res, signedIn.user.email);
    return { user: signedIn.user };
  }
}
