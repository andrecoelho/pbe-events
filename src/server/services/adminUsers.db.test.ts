// User management (#58) against a real database. Needs a local database (src/server/testing/localDatabase.ts).
import {
  createResetToken,
  getAdminUser,
  resetPasswordWithToken,
  searchUsers,
  setUserDisabled
} from '@/server/services/adminUsers';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

// Each test gets its own user.
let userId = '';

describe.skipIf(!hasLocalDatabase)('user management', () => {
  beforeEach(async () => {
    userId = `test-users-${Bun.randomUUIDv7()}`;
    await sql`
      INSERT INTO users (id, email, password, first_name, last_name)
      VALUES (${userId}, ${`${userId}@example.com`}, ${await Bun.password.hash('old-password')}, 'Percent_Test', 'User')
    `;
  });

  afterEach(async () => {
    await sql`DELETE FROM users WHERE id = ${userId}`;
  });

  test('last active is when a session was last used, and unknown for sessions from before that was recorded', async () => {
    await sql`INSERT INTO sessions (id, user_id, expires_at) VALUES (${`${userId}-old`}, ${userId}, now() + interval '9 days')`;

    expect((await getAdminUser(userId))?.last_active_at).toBeNull();

    // As createSession and renewals record it. (Importing session.ts here would clash with route.test.ts's mock.)
    await sql`
      INSERT INTO sessions (id, user_id, expires_at, last_used_at)
      VALUES (${`${userId}-new`}, ${userId}, now() + interval '30 days', now() - interval '2 days')
    `;

    const lastActive = (await getAdminUser(userId))?.last_active_at;

    expect(Math.round((Date.now() - (lastActive?.getTime() ?? 0)) / 86_400_000)).toBe(2);

    await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
  });

  test('search matches email or name, and treats % and _ literally', async () => {
    expect((await searchUsers(userId, 10)).map((u) => u.id)).toEqual([userId]);
    expect((await searchUsers('percent_test user', 10)).map((u) => u.id)).toContain(userId);
    expect((await searchUsers('percent%test', 10)).map((u) => u.id)).not.toContain(userId);
  });

  test('a reset link works once, and a new one cancels the last', async () => {
    const first = await createResetToken(userId, 'admin');
    const second = await createResetToken(userId, 'admin');

    expect(await resetPasswordWithToken(first, 'new-password-1')).toBeNull();
    expect(await resetPasswordWithToken(second, 'new-password-2')).toBe(userId);
    expect(await resetPasswordWithToken(second, 'new-password-3')).toBeNull();

    const [row] = await sql`SELECT password FROM users WHERE id = ${userId}`;

    expect(await Bun.password.verify('new-password-2', row.password)).toBe(true);
  });

  test('an expired link doesn’t work', async () => {
    const token = await createResetToken(userId, 'admin');

    await sql`UPDATE password_reset_tokens SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE user_id = ${userId}`;

    expect(await resetPasswordWithToken(token, 'new-password-4')).toBeNull();
  });

  test('disable and enable', async () => {
    await setUserDisabled(userId, true);
    expect((await getAdminUser(userId))?.disabled_at).not.toBeNull();

    await setUserDisabled(userId, false);
    expect((await getAdminUser(userId))?.disabled_at).toBeNull();
  });
});
