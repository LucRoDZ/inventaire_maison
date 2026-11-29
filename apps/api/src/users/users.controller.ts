import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  HOUSEHOLD_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  USERNAME_PATTERN,
  type AuditEventDto,
  type PasswordResetDto,
  type UserDto,
} from '@inventaire/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { clientInfo } from '../auth/auth.controller';
import { PasswordResetService } from '../auth/password-reset.service';
import { Roles } from '../auth/roles.decorator';
import { SessionService } from '../auth/session.service';
import { parseBody, parseId } from '../common/validation';
import { UsersService } from './users.service';

// Length only: the policy (with its own French message) is applied by the service.
const password = z.string().min(1).max(PASSWORD_MAX_LENGTH);
const role = z.enum(['admin', 'member']);
// The pseudo is compared and stored in lowercase.
const username = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => USERNAME_PATTERN.test(value));

const householdId = z.number().int().min(1).max(2_147_483_647);
const householdName = z.string().trim().min(1).max(HOUSEHOLD_NAME_MAX_LENGTH);

// The household is mandatory: an existing one, or a new one created with the account.
const createSchema = z.union([
  z.object({ username, password, role: role.default('member'), householdId }).strict(),
  z
    .object({ username, password, role: role.default('member'), newHouseholdName: householdName })
    .strict(),
]);

const patchSchema = z
  .object({ role, disabled: z.literal(false), householdId })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0);

const CREATE_ERROR =
  'Compte invalide : pseudo de 3 à 30 caractères (a-z, 0-9, _ . -), mot de passe et foyer requis';
const auditQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(200) });

/** Account administration: the whole controller is reserved to the admin (404 for a member). */
@Controller('users')
@Roles('admin')
export class UsersController {
  constructor(
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(PasswordResetService) private readonly resets: PasswordResetService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async journal(
    req: Request,
    event: 'admin.user.create' | 'admin.user.update' | 'admin.user.deactivate',
    target: { id: number; username?: string },
    details?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      event,
      userId: target.id,
      username: target.username ?? null,
      actorId: req.user!.id,
      ...clientInfo(req),
      ...(details ? { details } : {}),
    });
  }

  @Get()
  list(): Promise<UserDto[]> {
    return this.users.list();
  }

  @Post()
  async create(@Req() req: Request, @Body() body: unknown): Promise<UserDto> {
    const created = await this.users.create(parseBody(createSchema, body, CREATE_ERROR));
    await this.journal(req, 'admin.user.create', created, { role: created.role });
    return created;
  }

  /** The security journal, newest first. */
  @Get('audit-events')
  auditEvents(@Query() query: unknown): Promise<AuditEventDto[]> {
    const parsed = auditQuery.safeParse(query);
    return this.audit.list(parsed.success ? parsed.data.limit : 200);
  }

  /** « Déconnecter tout le monde »: every session of every account, but the admin's own. */
  @Post('sessions/revoke-all')
  @HttpCode(204)
  async revokeAllSessions(@Req() req: Request): Promise<void> {
    const revoked = await this.sessions.deleteAllExcept(req.user!.sessionId);
    await this.audit.record({
      event: 'admin.sessions.revoke_all',
      userId: req.user!.id,
      username: req.user!.username,
      actorId: req.user!.id,
      ...clientInfo(req),
      details: { revokedSessions: revoked },
    });
  }

  /**
   * « Réinitialiser le mot de passe »: a temporary password, shown once to the admin, the forced
   * change at the next sign-in, and every session of the account closed.
   */
  @Post(':id/password-reset')
  @HttpCode(200)
  async resetPassword(@Req() req: Request, @Param('id') rawId: string): Promise<PasswordResetDto> {
    const username = await this.users.resetTarget(req.user!.id, parseId(rawId));
    const [result] = await this.resets.reset({
      username: username.toLowerCase(),
      actorId: req.user!.id,
      ip: clientInfo(req).ip,
    });
    if (!result) throw new ConflictException('Ce compte est désactivé.');
    return result;
  }

  @Patch(':id')
  async update(
    @Req() req: Request,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<UserDto> {
    const id = parseId(rawId);
    const patch = parseBody(
      patchSchema,
      body,
      'Modification invalide : rôle, réactivation ou foyer',
    );
    const updated = await this.users.update(req.user!.id, id, patch);
    await this.journal(req, 'admin.user.update', updated, patch);
    return updated;
  }

  @Delete(':id')
  @HttpCode(204)
  async deactivate(@Req() req: Request, @Param('id') rawId: string): Promise<void> {
    const id = parseId(rawId);
    await this.users.deactivate(req.user!.id, id);
    await this.journal(req, 'admin.user.deactivate', { id });
  }
}
