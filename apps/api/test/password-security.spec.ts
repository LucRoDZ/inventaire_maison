import type { INestApplication } from '@nestjs/common';
import { PASSWORD_CHANGE_REQUIRED, PASSWORD_POLICY_ERROR } from '@inventaire/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../src/audit/audit.service';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { parseCliArgs } from '../src/auth/reset-passwords.cli';
import { createTestApp } from './create-test-app';
import {
  cookieValue,
  createHousehold,
  createUser,
  DAY,
  FakeClock,
  HOUSEHOLD,
  ORIGIN,
  ownerPool,
  resetAll,
  seedHousehold,
} from './helpers';

/**
 * Passwords and sessions hardening: forced change after a reset, the reset itself (admin button
 * and script) touching nothing but the credentials and sessions, and the security journal.
 */

let app: INestApplication;
let clock: FakeClock;
let adminId: number;
let memberId: number;
let otherId: number;
let disabledId: number;

const server = () => app.getHttpServer();
const q = async <T extends object>(text: string, params: unknown[] = []) =>
  (await ownerPool().query<T>(text, params)).rows;

function as(cookie: string) {
  const agent = request(server());
  return {
    get: (url: string) => agent.get(url).set('Cookie', cookie),
    post: (url: string) => agent.post(url).set('Origin', ORIGIN).set('Cookie', cookie),
    delete: (url: string) => agent.delete(url).set('Origin', ORIGIN).set('Cookie', cookie),
    patch: (url: string) => agent.patch(url).set('Origin', ORIGIN).set('Cookie', cookie),
  };
}

const attempt = (username: string, password: string, userAgent = 'vitest') =>
  request(server())
    .post('/api/auth/login')
    .set('Origin', ORIGIN)
    .set('User-Agent', userAgent)
    .send({ username, password });

async function login(username: string, password = 'motdepasse1'): Promise<string> {
  const res = await attempt(username, password);
  expect(res.status, `login ${username}`).toBe(200);
  return `inv_session=${cookieValue(res, 'inv_session')}`;
}

/** Row count of every table but those a reset may write. */
async function otherTablesCounts(): Promise<Record<string, number>> {
  const tables = await q<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'
       AND tablename NOT IN ('users', 'sessions', 'audit_events', '__drizzle_migrations')
     ORDER BY tablename`,
  );
  const counts: Record<string, number> = {};
  for (const { tablename } of tables) {
    const [row] = await q<{ n: string }>(`SELECT count(*) AS n FROM "${tablename}"`);
    counts[tablename] = Number(row!.n);
  }
  return counts;
}

/** Everything about the accounts a reset must leave as it is. */
const untouchedUserColumns = () =>
  q(
    `SELECT id, household_id, username, role, disabled_at, created_at, password_changed_at
       FROM users ORDER BY id`,
  );

beforeAll(async () => {
  clock = new FakeClock();
  app = await createTestApp({ clock });
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetAll();
  await seedHousehold(app);
  const other = await createHousehold(app, 'Foyer Beta');
  adminId = await createUser(app, { username: 'root', password: 'motdepasse1', role: 'admin' });
  memberId = await createUser(app, { username: 'membre', password: 'motdepasse1' });
  otherId = await createUser(app, {
    username: 'voisin',
    password: 'motdepasse1',
    householdId: other,
  });
  disabledId = await createUser(app, {
    username: 'parti',
    password: 'motdepasse1',
    disabled: true,
  });
});

describe('forced password change', () => {
  async function flag(id: number) {
    await q('UPDATE users SET must_change_password = true WHERE id = $1', [id]);
  }

  it('lets the account sign in, then answers 403 PASSWORD_CHANGE_REQUIRED everywhere else', async () => {
    await flag(memberId);
    const res = await attempt('membre', 'motdepasse1');
    expect(res.status).toBe(200);
    expect(res.body.mustChangePassword).toBe(true);
    const cookie = `inv_session=${cookieValue(res, 'inv_session')}`;

    const home = await as(cookie).get('/api/home');
    expect(home.status).toBe(403);
    expect(home.body.code).toBe(PASSWORD_CHANGE_REQUIRED);
    expect((await as(cookie).get('/api/auth/sessions')).status).toBe(403);
    expect((await as(cookie).post('/api/push/subscriptions').send({})).status).toBe(403);
    expect((await as(cookie).get('/api/auth/me')).body.mustChangePassword).toBe(true);
  });

  it('clears the flag, records the date and closes the other sessions once the password is changed', async () => {
    await flag(memberId);
    const first = await login('membre');
    const second = await login('membre');
    const res = await as(first)
      .post('/api/auth/password')
      .send({ currentPassword: 'motdepasse1', newPassword: 'Velo-Rouge-42' });
    expect(res.status).toBe(204);

    const [row] = await q<{ must_change_password: boolean; password_changed_at: Date | null }>(
      'SELECT must_change_password, password_changed_at FROM users WHERE id = $1',
      [memberId],
    );
    expect(row).toEqual({ must_change_password: false, password_changed_at: clock.now() });
    expect((await as(first).get('/api/home')).status).toBe(200);
    expect((await as(second).get('/api/auth/me')).status).toBe(401);
  });

  it('still allows signing out', async () => {
    await flag(memberId);
    const cookie = await login('membre');
    expect((await as(cookie).post('/api/auth/logout')).status).toBe(204);
    expect((await as(cookie).get('/api/auth/me')).status).toBe(401);
  });
});

describe('password change', () => {
  it('applies the policy, with its code and its French message', async () => {
    const cookie = await login('membre');
    const res = await as(cookie)
      .post('/api/auth/password')
      .send({ currentPassword: 'motdepasse1', newPassword: 'Password123!' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: PASSWORD_POLICY_ERROR, failures: ['common'] });
    expect(res.body.message).toMatch(/trop courant/);
  });

  it('refuses the username inside the new password', async () => {
    const cookie = await login('membre');
    const res = await as(cookie)
      .post('/api/auth/password')
      .send({ currentPassword: 'motdepasse1', newPassword: 'Membre-2026!' });
    expect(res.body.failures).toEqual(['username']);
  });

  it('refuses a new password identical to the current one', async () => {
    await createUser(app, { username: 'fort', password: 'Velo-Rouge-42' });
    const cookie = await login('fort', 'Velo-Rouge-42');
    const res = await as(cookie)
      .post('/api/auth/password')
      .send({ currentPassword: 'Velo-Rouge-42', newPassword: 'Velo-Rouge-42' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/différent/);
  });
});

describe('admin reset (button)', () => {
  it('returns a temporary password once, closes the sessions and forces the change', async () => {
    const admin = await login('root');
    const member = await login('membre');
    const res = await as(admin).post(`/api/users/${memberId}/password-reset`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ username: 'membre', temporaryPassword: expect.any(String) });
    const temporary = res.body.temporaryPassword as string;
    expect(temporary).toHaveLength(16);

    expect((await as(member).get('/api/auth/me')).status).toBe(401);
    expect((await attempt('membre', 'motdepasse1')).status).toBe(401);
    const signedIn = await attempt('membre', temporary);
    expect(signedIn.body.mustChangePassword).toBe(true);
    // The temporary password is nowhere in the database, in clear.
    const dump =
      JSON.stringify(await q('SELECT * FROM users')) +
      JSON.stringify(await q('SELECT * FROM audit_events'));
    expect(dump).not.toContain(temporary);
    const [entry] = await q<{ actor_id: number; user_id: number }>(
      `SELECT actor_id, user_id FROM audit_events WHERE event = 'password.reset'`,
    );
    expect(entry).toEqual({ actor_id: adminId, user_id: memberId });
  });

  it('refuses the admin own account and disabled accounts, and is 404 for a member', async () => {
    const admin = await login('root');
    expect((await as(admin).post(`/api/users/${adminId}/password-reset`)).status).toBe(409);
    expect((await as(admin).post(`/api/users/${disabledId}/password-reset`)).status).toBe(409);
    expect((await as(admin).post('/api/users/99999/password-reset')).status).toBe(404);
    const member = await login('membre');
    expect((await as(member).post(`/api/users/${otherId}/password-reset`)).status).toBe(404);
  });
});

describe('reset of every account (script)', () => {
  it('changes only the credentials and the sessions: every other table keeps its rows', async () => {
    await login('membre');
    await login('voisin');
    // A push subscription and a stock movement, so that household tables are not all empty.
    await q(
      `INSERT INTO push_subscriptions (household_id, user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, 'https://push.example.test/x', 'k', 'a')`,
      [HOUSEHOLD, memberId],
    );
    const countsBefore = await otherTablesCounts();
    const usersBefore = await untouchedUserColumns();
    const hashesBefore = await q<{ id: number; password_hash: string }>(
      'SELECT id, password_hash FROM users ORDER BY id',
    );
    expect(Object.values(countsBefore).some((n) => n > 0)).toBe(true);

    const results = await app.get(PasswordResetService).reset();

    expect(results.map((r) => r.username).sort()).toEqual(['membre', 'root', 'voisin']);
    expect(await otherTablesCounts()).toEqual(countsBefore);
    expect(await untouchedUserColumns()).toEqual(usersBefore);
    expect(await q('SELECT 1 FROM sessions')).toHaveLength(0);

    const after = await q<{ id: number; password_hash: string; must_change_password: boolean }>(
      'SELECT id, password_hash, must_change_password FROM users ORDER BY id',
    );
    for (const row of after) {
      const before = hashesBefore.find((h) => h.id === row.id)!;
      if (row.id === disabledId) {
        // A disabled account is left exactly as it was.
        expect(row).toMatchObject({
          password_hash: before.password_hash,
          must_change_password: false,
        });
      } else {
        expect(row.password_hash).not.toBe(before.password_hash);
        expect(row.password_hash).toMatch(/^\$argon2id\$/);
        expect(row.must_change_password).toBe(true);
      }
    }
    for (const { username, temporaryPassword } of results) {
      const res = await attempt(username, temporaryPassword);
      expect(res.status).toBe(200);
      expect(res.body.mustChangePassword).toBe(true);
    }
  });

  it('can target one account only', async () => {
    const root = await login('root');
    const results = await app.get(PasswordResetService).reset({ username: 'membre' });
    expect(results.map((r) => r.username)).toEqual(['membre']);
    expect((await as(root).get('/api/auth/me')).status).toBe(200);
    const [row] = await q<{ must_change_password: boolean }>(
      `SELECT must_change_password FROM users WHERE username = 'root'`,
    );
    expect(row!.must_change_password).toBe(false);
  });

  it('lists the accounts without changing anything in dry run', async () => {
    const before = await q('SELECT password_hash, must_change_password FROM users ORDER BY id');
    const targets = await app.get(PasswordResetService).targets();
    expect(targets.map((t) => t.username)).toEqual(['membre', 'root', 'voisin']);
    expect(await q('SELECT password_hash, must_change_password FROM users ORDER BY id')).toEqual(
      before,
    );
  });

  it('parses its options: dry run by default, --apply, --user', () => {
    expect(parseCliArgs([])).toEqual({ apply: false, username: undefined, help: false });
    expect(parseCliArgs(['--dry-run'])).toMatchObject({ apply: false });
    expect(parseCliArgs(['--apply', '--user', 'Membre'])).toMatchObject({
      apply: true,
      username: 'membre',
    });
    expect(() => parseCliArgs(['--apply', '--dry-run'])).toThrow();
    expect(() => parseCliArgs(['--user', 'a b'])).toThrow();
    expect(() => parseCliArgs(['--force'])).toThrow();
  });
});

describe('sessions', () => {
  it('lets a user list their devices and close the other ones', async () => {
    const phone = await login('membre');
    await login('membre');
    await login('root');
    const list = await as(phone).get('/api/auth/sessions');
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ userAgent: 'vitest', ip: expect.any(String) });

    expect((await as(phone).post('/api/auth/sessions/revoke-others')).status).toBe(204);
    expect((await as(phone).get('/api/auth/sessions')).body).toHaveLength(1);
    // Another account keeps its session.
    expect(
      await q(
        `SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.username = 'root'`,
      ),
    ).toHaveLength(1);
  });

  it('lets the admin sign everybody out but themselves', async () => {
    const admin = await login('root');
    const member = await login('membre');
    const neighbour = await login('voisin');
    expect((await as(admin).post('/api/users/sessions/revoke-all')).status).toBe(204);
    expect((await as(admin).get('/api/auth/me')).status).toBe(200);
    expect((await as(member).get('/api/auth/me')).status).toBe(401);
    expect((await as(neighbour).get('/api/auth/me')).status).toBe(401);
  });

  it('records the client address of a new session', async () => {
    await login('membre');
    const [row] = await q<{ ip: string | null }>('SELECT ip FROM sessions');
    expect(row!.ip).toBeTruthy();
  });
});

describe('security journal', () => {
  it('records successful and failed sign-ins with username, address and user agent, never a secret', async () => {
    await attempt('membre', 'motdepasse1', 'Telephone/1.0');
    await attempt('membre', 'mauvais-secret', 'Pirate/2.0');
    await attempt('inconnu', 'autre-secret', 'Pirate/2.0');
    const rows = await q<{
      event: string;
      username: string;
      ip: string;
      user_agent: string;
      details: unknown;
    }>('SELECT event, username, ip, user_agent, details FROM audit_events ORDER BY id');
    expect(rows.map((r) => [r.event, r.username, r.user_agent])).toEqual([
      ['login.success', 'membre', 'Telephone/1.0'],
      ['login.failure', 'membre', 'Pirate/2.0'],
      // What was typed for an unknown account may be a password: it is not kept.
      ['login.failure', null, 'Pirate/2.0'],
    ]);
    for (const row of rows) expect(row.ip).toBeTruthy();
    const all = JSON.stringify(rows);
    for (const secret of ['motdepasse1', 'mauvais-secret', 'autre-secret']) {
      expect(all).not.toContain(secret);
    }
  });

  it('records admin actions and push subscriptions', async () => {
    const admin = await login('root');
    await as(admin).delete(`/api/users/${memberId}`);
    const member = await login('voisin');
    await as(member)
      .post('/api/push/subscriptions')
      .send({ endpoint: 'https://push.example.test/abc', keys: { p256dh: 'k', auth: 'a' } });
    const events = (await q<{ event: string }>('SELECT event FROM audit_events ORDER BY id')).map(
      (r) => r.event,
    );
    expect(events).toEqual(expect.arrayContaining(['admin.user.deactivate', 'push.subscribe']));
    const [push] = await q<{ details: Record<string, unknown> }>(
      `SELECT details FROM audit_events WHERE event = 'push.subscribe'`,
    );
    // The endpoint path is a capability: only the host is kept.
    expect(push!.details).toEqual({ service: 'push.example.test' });
  });

  it('is shown to the admin only, and purged after 90 days', async () => {
    await login('membre');
    const admin = await login('root');
    const list = await as(admin).get('/api/users/audit-events');
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThanOrEqual(2);
    clock.advance(91 * DAY);
    await app.get(AuditService).purge();
    expect(await q('SELECT 1 FROM audit_events')).toHaveLength(0);
  });
});

describe('long passwords', () => {
  it('signs in with a 128-character password made of emoji (characters, not UTF-16 units)', async () => {
    const password = 'Aa1!' + '\u{1F96B}'.repeat(124);
    expect([...password]).toHaveLength(128);
    await createUser(app, { username: 'emoji', password });
    expect((await attempt('emoji', password)).status).toBe(200);
  });
});

describe('deactivation', () => {
  it('also deletes the subscriptions left in a former household', async () => {
    const member = await login('membre');
    await as(member)
      .post('/api/push/subscriptions')
      .send({ endpoint: 'https://push.example.test/old', keys: { p256dh: 'k', auth: 'a' } });
    const [beta] = await q<{ id: number }>(`SELECT id FROM households WHERE name = 'Foyer Beta'`);
    const admin = await login('root');
    // The move already drops the subscription of the former household.
    expect(
      (await as(admin).patch(`/api/users/${memberId}`).send({ householdId: beta!.id })).status,
    ).toBe(200);
    expect(await q('SELECT 1 FROM push_subscriptions WHERE user_id = $1', [memberId])).toHaveLength(
      0,
    );
    // A row left behind by an older version of the move goes at deactivation.
    await q(
      `INSERT INTO push_subscriptions (household_id, user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, 'https://push.example.test/left', 'k', 'a')`,
      [HOUSEHOLD, memberId],
    );
    expect((await as(admin).delete(`/api/users/${memberId}`)).status).toBe(204);
    expect(await q('SELECT 1 FROM push_subscriptions WHERE user_id = $1', [memberId])).toHaveLength(
      0,
    );
  });

  it('deletes the push subscriptions of the account', async () => {
    const member = await login('membre');
    await as(member)
      .post('/api/push/subscriptions')
      .send({ endpoint: 'https://push.example.test/m', keys: { p256dh: 'k', auth: 'a' } });
    expect(await q('SELECT 1 FROM push_subscriptions WHERE user_id = $1', [memberId])).toHaveLength(
      1,
    );
    const admin = await login('root');
    expect((await as(admin).delete(`/api/users/${memberId}`)).status).toBe(204);
    expect(await q('SELECT 1 FROM push_subscriptions WHERE user_id = $1', [memberId])).toHaveLength(
      0,
    );
  });
});
