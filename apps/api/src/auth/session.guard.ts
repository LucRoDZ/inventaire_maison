import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PASSWORD_CHANGE_REQUIRED } from '@inventaire/shared';
import type { Request, Response } from 'express';
import { HouseholdContext } from '../common/household-context';
import { PASSWORD_CHANGE_REQUIRED_MESSAGE, UNAUTHENTICATED_MESSAGE } from './auth.constants';
import { AuthCookieService } from './auth-cookie.service';
import { ALLOWED_DURING_PASSWORD_CHANGE } from './password-change.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { SessionService } from './session.service';

/**
 * Global guard: every route needs a valid session unless marked @Public(). It also binds the
 * request to the household of the account (TenantDb reads it). While the account must change its
 * password, every route but those marked @AllowedDuringPasswordChange() answers 403
 * PASSWORD_CHANGE_REQUIRED.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuthCookieService) private readonly cookies: AuthCookieService,
    @Inject(HouseholdContext) private readonly household: HouseholdContext,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const token = (req.cookies as Record<string, unknown> | undefined)?.[this.cookies.name];
    if (typeof token !== 'string' || token === '') {
      throw new UnauthorizedException(UNAUTHENTICATED_MESSAGE);
    }

    const user = await this.sessions.validate(token);
    if (!user) {
      this.cookies.clear(res);
      throw new UnauthorizedException(UNAUTHENTICATED_MESSAGE);
    }
    req.user = user;
    if (user.mustChangePassword) {
      const allowed = this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOWED_DURING_PASSWORD_CHANGE,
        [context.getHandler(), context.getClass()],
      );
      if (!allowed) {
        throw new ForbiddenException({
          statusCode: 403,
          code: PASSWORD_CHANGE_REQUIRED,
          message: PASSWORD_CHANGE_REQUIRED_MESSAGE,
        });
      }
    }
    // From here on, every access to household data in this request is bound to this household.
    this.household.set(user.householdId);
    return true;
  }
}
