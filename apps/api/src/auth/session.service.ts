import { createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { SessionDto } from '@inventaire/shared';
import { and, desc, eq, ne } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/env.schema';
import { DB, type Database, type Executor } from '../database/database.module';
import { sessions, users } from '../database/schema';
import { SESSION_IDLE_TIMEOUT_MS, SESSION_TOUCH_AFTER_MS, SESSION_TTL_MS } from './auth.constants';
import type { RequestUser } from './auth.types';

export interface CreatedSession {
  token: string;
  expiresAt: Date;
}

/**
 * Database id of a session: HMAC-SHA256 of the opaque token, keyed with SESSION_SECRET.
 * The token itself is never stored; changing the secret invalidates every session.
 */
export function sessionId(secret: string, token: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

/**
 * Sessions: a new random token at every sign-in, an absolute lifetime of 30 days from the sign-in
 * (never extended) and an idle timeout of 7 days.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: Pick<AppConfig, 'SESSION_SECRET'>,
  ) {}

  /** Opaque scope of the device data of an account in its household (`AuthUser.dataScope`). */
  dataScope(userId: number, householdId: number): string {
    return createHmac('sha256', this.config.SESSION_SECRET)
      .update(`data-scope:${userId}:${householdId}`)
      .digest('hex')
      .slice(0, 32);
  }

  /** Public id of a session (Compte > Appareils): derived from its database id, not the token. */
  publicId(id: string): string {
    return createHmac('sha256', this.config.SESSION_SECRET)
      .update(`session-public:${id}`)
      .digest('hex')
      .slice(0, 24);
  }

  private idOf(token: string): string {
    return sessionId(this.config.SESSION_SECRET, token);
  }

  async create(
    userId: number,
    userAgent: string | undefined,
    ip: string | undefined,
    executor: Executor = this.db,
  ): Promise<CreatedSession> {
    const token = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await executor.insert(sessions).values({
      id: this.idOf(token),
      userId,
      expiresAt,
      createdAt: now,
      lastSeenAt: now,
      userAgent: userAgent?.slice(0, 255) ?? null,
      ip: ip?.slice(0, 64) ?? null,
    });
    return { token, expiresAt };
  }

  async validate(token: string): Promise<RequestUser | null> {
    const id = this.idOf(token);
    const [row] = await this.db
      .select({
        expiresAt: sessions.expiresAt,
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
        userId: users.id,
        username: users.username,
        role: users.role,
        householdId: users.householdId,
        disabledAt: users.disabledAt,
        mustChangePassword: users.mustChangePassword,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.id, id));
    if (!row) return null;

    const now = this.clock.now().getTime();
    const expired =
      row.expiresAt.getTime() <= now ||
      // Sessions extended by the former sliding expiry still end 30 days after their sign-in.
      row.createdAt.getTime() + SESSION_TTL_MS <= now ||
      row.lastSeenAt.getTime() + SESSION_IDLE_TIMEOUT_MS <= now;
    if (expired || row.disabledAt !== null) {
      await this.db.delete(sessions).where(eq(sessions.id, id));
      return null;
    }
    if (now - row.lastSeenAt.getTime() > SESSION_TOUCH_AFTER_MS) {
      await this.db
        .update(sessions)
        .set({ lastSeenAt: new Date(now) })
        .where(eq(sessions.id, id));
    }
    return {
      id: row.userId,
      username: row.username,
      role: row.role as RequestUser['role'],
      householdId: row.householdId,
      sessionId: id,
      mustChangePassword: row.mustChangePassword,
    };
  }

  /** The open sessions of a user, most recently used first. */
  async listForUser(userId: number, currentSessionId: string): Promise<SessionDto[]> {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(desc(sessions.lastSeenAt));
    const now = this.clock.now().getTime();
    return rows
      .filter(
        (row) =>
          row.expiresAt.getTime() > now &&
          row.createdAt.getTime() + SESSION_TTL_MS > now &&
          row.lastSeenAt.getTime() + SESSION_IDLE_TIMEOUT_MS > now,
      )
      .map((row) => ({
        id: this.publicId(row.id),
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
        userAgent: row.userAgent,
        ip: row.ip,
        current: row.id === currentSessionId,
      }));
  }

  async delete(sessionId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
  }

  /** Revokes every session of a user, optionally keeping one. Returns the number revoked. */
  async deleteForUser(
    userId: number,
    exceptSessionId?: string,
    executor: Executor = this.db,
  ): Promise<number> {
    const deleted = await executor
      .delete(sessions)
      .where(
        exceptSessionId === undefined
          ? eq(sessions.userId, userId)
          : and(eq(sessions.userId, userId), ne(sessions.id, exceptSessionId)),
      )
      .returning({ id: sessions.id });
    return deleted.length;
  }

  /** Revokes every session of every account but one (the admin who asked). */
  async deleteAllExcept(exceptSessionId: string): Promise<number> {
    const deleted = await this.db
      .delete(sessions)
      .where(ne(sessions.id, exceptSessionId))
      .returning({ id: sessions.id });
    return deleted.length;
  }
}
