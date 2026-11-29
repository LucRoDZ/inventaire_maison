import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthUser } from '@inventaire/shared';
import { eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { CLOCK, type Clock } from '../common/clock';
import { DB, type Database } from '../database/database.module';
import { users } from '../database/schema';
import {
  LOGIN_FAILURE_MESSAGE,
  SAME_PASSWORD_MESSAGE,
  WRONG_CURRENT_PASSWORD_MESSAGE,
} from './auth.constants';
import { LoginThrottleService, TooManyAttemptsException } from './login-throttle.service';
import { assertPasswordPolicy } from './password-policy';
import { PasswordService } from './password.service';
import { lockUser } from './user-lock';
import { SessionService, type CreatedSession } from './session.service';

export interface ClientInfo {
  ip: string;
  userAgent: string | undefined;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(LoginThrottleService) private readonly throttle: LoginThrottleService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Same answer, and the same argon2 work (a dummy hash), for an unknown username, a disabled
   * account or a wrong password. Every outcome is written to the security journal.
   */
  async login(
    username: string,
    password: string,
    client: ClientInfo,
  ): Promise<{ user: AuthUser; session: CreatedSession }> {
    const key = LoginThrottleService.key(username);
    const journal = { username: key, ip: client.ip, userAgent: client.userAgent };
    // Counted as a failure from here on, and forgotten only once the password is right.
    try {
      await this.throttle.reserve(username, client.ip);
    } catch (error) {
      if (error instanceof TooManyAttemptsException) {
        await this.audit.record({ event: 'login.blocked', ...journal });
      }
      throw error;
    }

    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(sql`lower(${users.username})`, key));

    if (!row || row.disabledAt !== null) {
      await this.passwords.verifyDummy(password);
      await this.audit.record({
        event: 'login.failure',
        userId: row?.id ?? null,
        ...journal,
        // What was typed for an unknown account may be a password typed in the wrong field: it is
        // not kept.
        username: row ? key : null,
        details: { reason: row ? 'disabled' : 'unknown_user' },
      });
      throw new UnauthorizedException(LOGIN_FAILURE_MESSAGE);
    }
    if (!(await this.passwords.verify(row.passwordHash, password))) {
      await this.audit.record({
        event: 'login.failure',
        userId: row.id,
        ...journal,
        details: { reason: 'wrong_password' },
      });
      throw new UnauthorizedException(LOGIN_FAILURE_MESSAGE);
    }
    // Under the user's lock, the password checked above must still be the current one: a password
    // change (or a deactivation) that finished meanwhile would otherwise leave this new session alive.
    const { session, mustChangePassword } = await this.db.transaction(async (tx) => {
      await lockUser(tx, row.id);
      const [current] = await tx
        .select({
          passwordHash: users.passwordHash,
          disabledAt: users.disabledAt,
          mustChangePassword: users.mustChangePassword,
        })
        .from(users)
        .where(eq(users.id, row.id));
      if (!current || current.passwordHash !== row.passwordHash || current.disabledAt !== null) {
        throw new UnauthorizedException(LOGIN_FAILURE_MESSAGE);
      }
      return {
        session: await this.sessions.create(row.id, client.userAgent, client.ip, tx),
        mustChangePassword: current.mustChangePassword,
      };
    });
    await this.throttle.clear(username, client.ip);
    await this.audit.record({ event: 'login.success', userId: row.id, ...journal });
    return {
      user: {
        id: row.id,
        username: row.username,
        role: row.role as AuthUser['role'],
        dataScope: this.sessions.dataScope(row.id, row.householdId),
        mustChangePassword,
      },
      session,
    };
  }

  /**
   * Changes the password of a user (policy applied, different from the current one), clears the
   * forced-change flag and revokes all of their other sessions. A wrong current password counts as
   * a failed login for the (username, IP) pair.
   */
  async changePassword(
    user: { id: number; username: string; sessionId: string },
    client: ClientInfo,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    assertPasswordPolicy(newPassword, user.username);
    await this.throttle.reserve(user.username, client.ip);
    // One transaction under the user's lock: the new hash and the revocation of the other sessions
    // are written together, and no login can slip a session in between.
    const revoked = await this.db
      .transaction(async (tx) => {
        await lockUser(tx, user.id);
        const [row] = await tx.select().from(users).where(eq(users.id, user.id));
        if (!row || !(await this.passwords.verify(row.passwordHash, currentPassword))) {
          throw new ForbiddenException(WRONG_CURRENT_PASSWORD_MESSAGE);
        }
        if (await this.passwords.verify(row.passwordHash, newPassword)) {
          throw new BadRequestException(SAME_PASSWORD_MESSAGE);
        }
        const passwordHash = await this.passwords.hash(newPassword);
        await tx
          .update(users)
          .set({ passwordHash, mustChangePassword: false, passwordChangedAt: this.clock.now() })
          .where(eq(users.id, user.id));
        return this.sessions.deleteForUser(user.id, user.sessionId, tx);
      })
      .catch(async (error: unknown) => {
        if (error instanceof ForbiddenException) {
          await this.audit.record({
            event: 'login.failure',
            userId: user.id,
            username: user.username,
            ...client,
            details: { reason: 'wrong_current_password' },
          });
        }
        throw error;
      });
    await this.throttle.clear(user.username, client.ip);
    await this.audit.record({
      event: 'password.change',
      userId: user.id,
      username: user.username,
      ...client,
      details: { revokedSessions: revoked },
    });
  }
}
