import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { households } from './households';

export const users = pgTable(
  'users',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    /** Every account belongs to exactly one household (D1); a household with accounts cannot be deleted. */
    householdId: integer('household_id')
      .notNull()
      .references(() => households.id),
    username: text().notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text().notNull().default('member'),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set by an admin reset: until the user picks a new password, only that change is allowed. */
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
  },
  (t) => [
    // Usernames are unique whatever their case.
    uniqueIndex('users_username_lower_key').on(sql`lower(${t.username})`),
    index('users_household_idx').on(t.householdId),
    check('users_role_check', sql`${t.role} in ('admin', 'member')`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    /** HMAC-SHA256 of the session token, keyed with SESSION_SECRET. */
    id: text().primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    userAgent: text('user_agent'),
    /** Client address when the session was created (null for sessions older than the column). */
    ip: text(),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    username: text().notNull(),
    ip: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('login_attempts_lookup_idx').on(t.username, t.ip, t.createdAt)],
);

/**
 * Security journal (sign-ins, password changes and resets, admin actions, push subscriptions).
 * Never holds a secret; purged after AUDIT_RETENTION_DAYS. The username is kept as typed (lower
 * case) so that failed sign-ins on unknown accounts are recorded too.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    event: text().notNull(),
    /** Account the event is about (null when unknown). No foreign key: the journal outlives rows. */
    userId: integer('user_id'),
    username: text(),
    /** Admin who acted, for admin actions. */
    actorId: integer('actor_id'),
    ip: text(),
    userAgent: text('user_agent'),
    details: jsonb(),
  },
  (t) => [
    index('audit_events_created_at_idx').on(t.createdAt),
    index('audit_events_user_idx').on(t.userId, t.createdAt),
  ],
);
