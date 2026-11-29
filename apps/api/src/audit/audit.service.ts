import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { AuditEventDto } from '@inventaire/shared';
import { desc, lt } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock';
import { DB, type Database, type Executor } from '../database/database.module';
import { auditEvents } from '../database/schema';

export const AUDIT_RETENTION_DAYS = 90;

export type AuditEventName =
  | 'login.success'
  | 'login.failure'
  | 'login.blocked'
  | 'logout'
  | 'password.change'
  | 'password.reset'
  | 'sessions.revoke_own'
  | 'admin.user.create'
  | 'admin.user.update'
  | 'admin.user.deactivate'
  | 'admin.sessions.revoke_all'
  | 'push.subscribe'
  | 'push.unsubscribe';

export interface AuditEntry {
  event: AuditEventName;
  userId?: number | null;
  username?: string | null;
  actorId?: number | null;
  ip?: string | null;
  userAgent?: string | null;
  /** Never a secret: no password, token, hash or push key. */
  details?: Record<string, unknown>;
}

/**
 * Security journal in the database. A failure to write is logged and swallowed: the journal never
 * blocks a sign-in. Inside a transaction (executor given), the entry commits or rolls back with it.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async record(entry: AuditEntry, executor?: Executor): Promise<void> {
    const values = {
      createdAt: this.clock.now(),
      event: entry.event,
      userId: entry.userId ?? null,
      username: entry.username?.slice(0, 64) ?? null,
      actorId: entry.actorId ?? null,
      ip: entry.ip?.slice(0, 64) ?? null,
      userAgent: entry.userAgent?.slice(0, 255) ?? null,
      details: entry.details ?? null,
    };
    if (executor) {
      await executor.insert(auditEvents).values(values);
      return;
    }
    try {
      await this.db.insert(auditEvents).values(values);
    } catch (error) {
      this.logger.error(`Journal de sécurité (${entry.event}) : ${(error as Error).message}`);
    }
  }

  async list(limit: number): Promise<AuditEventDto[]> {
    const rows = await this.db
      .select()
      .from(auditEvents)
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      event: row.event,
      username: row.username,
      ip: row.ip,
      userAgent: row.userAgent,
      details: (row.details as Record<string, unknown> | null) ?? null,
    }));
  }

  /** Removes the entries older than the retention, every night. */
  @Cron('15 3 * * *', { timeZone: 'Europe/Paris' })
  async purge(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - AUDIT_RETENTION_DAYS * 86_400_000);
    const deleted = await this.db
      .delete(auditEvents)
      .where(lt(auditEvents.createdAt, cutoff))
      .returning({ id: auditEvents.id });
    return deleted.length;
  }
}
