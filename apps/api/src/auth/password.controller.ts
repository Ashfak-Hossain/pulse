import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  registerBodySchema,
  type RegisterBody,
  resetPasswordBodySchema,
  type ResetPasswordBody,
  signInBodySchema,
  type SignedInResult,
  type SignInBody,
  signInCodeBodySchema,
  type SignInCodeBody,
  type SignedInOrChallenge,
} from '@pulse/contracts';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthCookies, readAuthCookies } from './auth-cookies.js';
import { Public } from './auth.guard.js';
import { AuthenticatorService } from './authenticator.service.js';
import { callerOf } from './caller.js';
import { PasswordService } from './password.service.js';
import { SessionService, type SignedIn } from './session.service.js';

// All answer 400 for wrong details, not 401: to our clients 401 means "your session has ended"
@Public()
@Controller('auth')
export class PasswordController {
  constructor(
    private readonly passwords: PasswordService,
    private readonly authenticators: AuthenticatorService,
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
  ): Promise<SignedInOrChallenge> {
    const result = await this.passwords.signIn(body, callerOf(req));
    return 'challenge' in result ? result : this.replaceSession(req, res, result);
  }

  // The second step, for an account with an authenticator app
  @Post('sign-in/authenticator')
  @HttpCode(200)
  async signInWithCode(
    @Body(new ZodValidationPipe(signInCodeBodySchema)) body: SignInCodeBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInResult> {
    return this.replaceSession(req, res, await this.authenticators.signIn(body, callerOf(req)));
  }

  // Signs in as well, since the emailed code proved who this is. An account with an authenticator
  // gets a challenge instead
  @Post('password/reset')
  @HttpCode(200)
  async reset(
    @Body(new ZodValidationPipe(resetPasswordBodySchema)) body: ResetPasswordBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignedInOrChallenge> {
    const result = await this.passwords.reset(body, callerOf(req));
    return 'challenge' in result ? result : this.replaceSession(req, res, result);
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
