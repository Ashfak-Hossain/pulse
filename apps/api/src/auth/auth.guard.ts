import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { adminRoleSchema, type AuthUser, isAdminRole } from '@pulse/contracts';
import type { Request } from 'express';
import { readAuthCookies } from './auth-cookies.js';
import { SessionService, type SignedInUser } from './session.service.js';

const PUBLIC = 'auth:public';
const ROLES = 'auth:roles';

// user is set only after AuthGuard let a non-public request through
type SignedInRequest = Request & { user?: SignedInUser };

/** Opens a route, or a whole controller, to callers who are not signed in. */
export const Public = () => SetMetadata(PUBLIC, true);

/** Only these roles may call the route (signing in is implied). */
export const Roles = (...roles: AuthUser['role'][]) => SetMetadata(ROLES, roles);

/** Who may run a campus's setup. A platform admin may too, on their own campus (the session's). */
export const CAMPUS_ADMINS = adminRoleSchema.options;

/** The signed-in user the guard attached to this request. Not for @Public() routes. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext): SignedInUser => {
    const user = context.switchToHttp().getRequest<SignedInRequest>().user;
    if (!user) throw new UnauthorizedException();
    return user;
  },
);

/**
 * Global: every route needs a live session unless it is @Public(); @Roles() narrows it, and admin
 * routes also need a session that used an authenticator code.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];

    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<SignedInRequest>();
    const { accessToken } = readAuthCookies(request);
    const user = accessToken ? await this.sessions.authenticate(accessToken) : undefined;

    if (!user) {
      throw new UnauthorizedException();
    }

    request.user = user;

    const roles = this.reflector.getAllAndOverride<AuthUser['role'][] | undefined>(ROLES, targets);

    if (roles && !roles.includes(user.role)) {
      throw new ForbiddenException();
    }

    // An admin route is one that only admins may call. The session decides, not whether an
    // authenticator exists: one that began with the password alone must not open it
    if (roles?.every(isAdminRole) && !user.secondFactor) {
      throw new ForbiddenException({
        message: 'Set up an authenticator app first',
        code: 'AUTHENTICATOR_REQUIRED',
      });
    }

    return true;
  }
}
