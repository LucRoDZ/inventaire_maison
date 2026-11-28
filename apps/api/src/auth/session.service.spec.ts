import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DAY, FakeClock, HOUR } from '../../test/helpers';
import { createTempDatabase, type TempDatabase } from '../../test/temp-database';
import { sessions, users } from '../database/schema';
import { SESSION_IDLE_TIMEOUT_MS, SESSION_TTL_MS } from './auth.constants';
import { sessionId, SessionService } from './session.service';

const SECRET = 'a-session-secret-of-at-least-32-chars';

let tmp: TempDatabase;
let clock: FakeClock;
let service: SessionService;
let userId: number;

beforeAll(async () => {
  tmp = await createTempDatabase();
});

afterAll(async () => {
  await tmp.drop();
});

beforeEach(async () => {
  await tmp.pool.query('TRUNCATE sessions, users, households RESTART IDENTITY CASCADE');
  await tmp.pool.query("INSERT INTO households (name) VALUES ('Famille')");
  clock = new FakeClock();
  service = new SessionService(tmp.db, clock, { SESSION_SECRET: SECRET });
  const [user] = await tmp.db
    .insert(users)
    .values({ username: 'lucas', passwordHash: 'x', householdId: 1 })
    .returning();
  userId = user!.id;
});

describe('SessionService', () => {
  it('stores only the HMAC-SHA256 of the token, keyed with SESSION_SECRET', async () => {
    const { token } = await service.create(userId, 'jest', '203.0.113.7');
    const rows = await tmp.db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(sessionId(SECRET, token));
    expect(rows[0]!.id).not.toBe(token);
    expect(rows[0]!.id).not.toBe(createHash('sha256').update(token).digest('hex'));
  });

  it('revokes every session when SESSION_SECRET changes', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    expect(await service.validate(token)).not.toBeNull();
    const rotated = new SessionService(tmp.db, clock, {
      SESSION_SECRET: 'another-secret-of-at-least-32-chars!',
    });
    expect(await rotated.validate(token)).toBeNull();
  });

  it('expires after 30 days', async () => {
    const { expiresAt } = await service.create(userId, undefined, undefined);
    expect(expiresAt.getTime() - clock.now().getTime()).toBe(SESSION_TTL_MS);
  });

  it('records the client address and the user agent at creation', async () => {
    await service.create(userId, 'jest', '203.0.113.7');
    const [row] = await tmp.db.select().from(sessions);
    expect(row).toMatchObject({ ip: '203.0.113.7', userAgent: 'jest' });
  });

  it('validates a session and touches last_seen_at at most once an hour', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    clock.advance(30 * 60 * 1000);
    expect((await service.validate(token))?.username).toBe('lucas');
    let [row] = await tmp.db.select().from(sessions);
    expect(row!.lastSeenAt.getTime()).toBe(row!.createdAt.getTime());
    clock.advance(HOUR);
    await service.validate(token);
    [row] = await tmp.db.select().from(sessions);
    expect(row!.lastSeenAt.getTime()).toBe(clock.now().getTime());
  });

  it('never extends a session past 30 days after the sign-in, even when used every day', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    for (let day = 1; day < 30; day++) {
      clock.advance(DAY);
      expect(await service.validate(token)).not.toBeNull();
    }
    clock.advance(DAY);
    expect(await service.validate(token)).toBeNull();
  });

  it('ends a session older than 30 days even if its expiry was extended (former sliding expiry)', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    await tmp.db.update(sessions).set({ expiresAt: new Date(clock.now().getTime() + 60 * DAY) });
    clock.advance(SESSION_TTL_MS + HOUR);
    await tmp.db.update(sessions).set({ lastSeenAt: clock.now() });
    expect(await service.validate(token)).toBeNull();
  });

  it('closes a session unused for 7 days', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    clock.advance(SESSION_IDLE_TIMEOUT_MS - HOUR);
    expect(await service.validate(token)).not.toBeNull();
    clock.advance(SESSION_IDLE_TIMEOUT_MS - HOUR);
    expect(await service.validate(token)).not.toBeNull();
    clock.advance(SESSION_IDLE_TIMEOUT_MS + 1000);
    expect(await service.validate(token)).toBeNull();
    expect(await tmp.db.select().from(sessions)).toHaveLength(0);
  });

  it('lists the sessions of a user without exposing their database id', async () => {
    const a = await service.create(userId, 'phone', '203.0.113.7');
    await service.create(userId, 'laptop', '198.51.100.2');
    const list = await service.listForUser(userId, sessionId(SECRET, a.token));
    expect(list).toHaveLength(2);
    expect(list.filter((s) => s.current).map((s) => s.userAgent)).toEqual(['phone']);
    for (const s of list) {
      expect(s.id).not.toBe(sessionId(SECRET, a.token));
      expect(s.id).toHaveLength(24);
    }
  });

  it('revokes every session of every account but one', async () => {
    const [other] = await tmp.db
      .insert(users)
      .values({ username: 'zoe', passwordHash: 'x', householdId: 1 })
      .returning();
    const kept = await service.create(userId, undefined, undefined);
    const mine = await service.create(userId, undefined, undefined);
    const theirs = await service.create(other!.id, undefined, undefined);
    expect(await service.deleteAllExcept(sessionId(SECRET, kept.token))).toBe(2);
    expect(await service.validate(kept.token)).not.toBeNull();
    expect(await service.validate(mine.token)).toBeNull();
    expect(await service.validate(theirs.token)).toBeNull();
  });

  it('deletes an expired session', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    clock.advance(SESSION_TTL_MS + 1000);
    expect(await service.validate(token)).toBeNull();
    expect(await tmp.db.select().from(sessions)).toHaveLength(0);
  });

  it('refuses the session of a disabled user', async () => {
    const { token } = await service.create(userId, undefined, undefined);
    await tmp.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, userId));
    expect(await service.validate(token)).toBeNull();
  });

  it('revokes every session of a user except the one kept', async () => {
    const a = await service.create(userId, undefined, undefined);
    const b = await service.create(userId, undefined, undefined);
    await service.deleteForUser(userId, sessionId(SECRET, a.token));
    expect(await service.validate(a.token)).not.toBeNull();
    expect(await service.validate(b.token)).toBeNull();
  });

  it('returns null for an unknown token', async () => {
    expect(await service.validate('nope')).toBeNull();
  });
});
