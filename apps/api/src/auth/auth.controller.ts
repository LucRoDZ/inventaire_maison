import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { PASSWORD_MAX_LENGTH, type AuthUser, type SessionDto } from '@inventaire/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthCookieService } from './auth-cookie.service';
import { AuthService, type ClientInfo } from './auth.service';
import { TooManyAttemptsException } from './login-throttle.service';
import { AllowedDuringPasswordChange } from './password-change.decorator';
import { Public } from './public.decorator';
import { SessionService } from './session.service';

const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  // UTF-16 units, the policy counts characters: room for 128 characters of any kind.
  password: z
    .string()
    .min(1)
    .max(PASSWORD_MAX_LENGTH * 4),
});

// Length only here: the policy itself (with its French message) is applied by the service.
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z
    .string()
    .min(1)
    .max(PASSWORD_MAX_LENGTH * 4),
});

/** Runs an action and adds Retry-After when the login throttle answers 429. */
async function withRetryAfter<T>(res: Response, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof TooManyAttemptsException) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    throw error;
  }
}

export function clientInfo(req: Request): ClientInfo {
  return { ip: req.ip ?? 'unknown', userAgent: req.get('user-agent') };
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuthCookieService) private readonly cookies: AuthCookieService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Pseudo et mot de passe requis');
    const { user, session } = await withRetryAfter(res, () =>
      this.auth.login(parsed.data.username, parsed.data.password, clientInfo(req)),
    );
    this.cookies.set(res, session.token, session.expiresAt);
    return user;
  }

  @AllowedDuringPasswordChange()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    if (req.user) {
      await this.sessions.delete(req.user.sessionId);
      await this.audit.record({
        event: 'logout',
        userId: req.user.id,
        username: req.user.username,
        ...clientInfo(req),
      });
    }
    this.cookies.clear(res);
  }

  @AllowedDuringPasswordChange()
  @Get('me')
  me(@Req() req: Request): AuthUser {
    const { id, username, role, householdId, mustChangePassword } = req.user!;
    return {
      id,
      username,
      role,
      dataScope: this.sessions.dataScope(id, householdId),
      mustChangePassword,
    };
  }

  @AllowedDuringPasswordChange()
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const parsed = passwordSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('Mot de passe actuel et nouveau mot de passe requis');
    }
    await withRetryAfter(res, () =>
      this.auth.changePassword(
        req.user!,
        clientInfo(req),
        parsed.data.currentPassword,
        parsed.data.newPassword,
      ),
    );
  }

  /** The open sessions of the signed-in account. */
  @Get('sessions')
  listSessions(@Req() req: Request): Promise<SessionDto[]> {
    return this.sessions.listForUser(req.user!.id, req.user!.sessionId);
  }

  /** « Déconnecter mes autres appareils »: every session of the account but this one. */
  @Post('sessions/revoke-others')
  @HttpCode(204)
  async revokeOtherSessions(@Req() req: Request): Promise<void> {
    const revoked = await this.sessions.deleteForUser(req.user!.id, req.user!.sessionId);
    await this.audit.record({
      event: 'sessions.revoke_own',
      userId: req.user!.id,
      username: req.user!.username,
      ...clientInfo(req),
      details: { revokedSessions: revoked },
    });
  }
}
