import { Inject, Injectable } from '@nestjs/common';
import type { PasswordResetDto } from '@inventaire/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { DB, type Database } from '../database/database.module';
import { sessions, users } from '../database/schema';
import { PasswordService } from './password.service';
import { generateTemporaryPassword } from './temporary-password';
import { lockUser } from './user-lock';

export interface ResetTarget {
  id: number;
  username: string;
}

export interface ResetOptions {
  /** Only this account (lower case); every active account otherwise. */
  username?: string;
  /** Admin who asked (journal); null for the command-line script. */
  actorId?: number | null;
  ip?: string | null;
}

/**
 * Admin password reset: for each active account, a random temporary password (policy-compliant,
 * cryptographic generator) hashed with argon2id, the forced-change flag set, and every session
 * deleted. One transaction for the whole batch. It writes `users.password_hash`,
 * `users.must_change_password`, the `sessions` table and the security journal, nothing else.
 * The temporary passwords are returned once and never stored nor logged.
 */
@Injectable()
export class PasswordResetService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The active accounts a reset would touch (dry run), by username. */
  async targets(username?: string): Promise<ResetTarget[]> {
    return this.db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(
        and(
          isNull(users.disabledAt),
          username === undefined ? undefined : eq(sql`lower(${users.username})`, username),
        ),
      )
      .orderBy(asc(users.username));
  }

  async reset(options: ResetOptions = {}): Promise<PasswordResetDto[]> {
    const targets = await this.targets(options.username);
    if (targets.length === 0) return [];
    // Hashing is slow: done before the transaction, so that the locks are held briefly.
    const prepared = await Promise.all(
      targets.map(async (target) => {
        const temporaryPassword = generateTemporaryPassword(target.username);
        return { ...target, temporaryPassword, hash: await this.passwords.hash(temporaryPassword) };
      }),
    );
    await this.db.transaction(async (tx) => {
      for (const target of prepared) await lockUser(tx, target.id);
      const ids = prepared.map((target) => target.id);
      // An account deactivated meanwhile is left alone.
      const still = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, ids), isNull(users.disabledAt)));
      const active = new Set(still.map((row) => row.id));
      for (const target of prepared) {
        if (!active.has(target.id)) continue;
        await tx
          .update(users)
          .set({ passwordHash: target.hash, mustChangePassword: true })
          .where(eq(users.id, target.id));
      }
      await tx.delete(sessions).where(inArray(sessions.userId, [...active]));
      for (const target of prepared) {
        if (!active.has(target.id)) continue;
        await this.audit.record(
          {
            event: 'password.reset',
            userId: target.id,
            username: target.username,
            actorId: options.actorId ?? null,
            ip: options.ip ?? null,
            details: { source: options.actorId ? 'admin' : 'script' },
          },
          tx,
        );
      }
      for (let i = prepared.length - 1; i >= 0; i--) {
        if (!active.has(prepared[i]!.id)) prepared.splice(i, 1);
      }
    });
    return prepared.map(({ username, temporaryPassword }) => ({ username, temporaryPassword }));
  }
}
