// The sessions a user is signed in on (#98): each records its address and browser, the admin user page lists them,
// and a super admin can sign one out. Runs the real server (testing/testServer.ts) against a local database.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import type { AdminUserResponse } from '@/types';

const PASSWORD = 'test-password';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1';
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

describe.skipIf(!hasLocalDatabase)('user sessions', () => {
  let server: TestServer;
  const key = Bun.randomUUIDv7();
  const admin = { id: `test-sessions-admin-${key}`, email: `sessions-admin-${key}@example.com` };
  const user = { id: `test-sessions-user-${key}`, email: `sessions-user-${key}@example.com` };

  // A request from a given address and browser, with a session cookie.
  const request = (path: string, client: { cookie: string; ip: string; ua?: string }, method = 'GET') =>
    fetch(`${server.url}${path}`, {
      method,
      headers: { Cookie: client.cookie, 'X-Real-IP': client.ip, 'User-Agent': client.ua ?? MAC_CHROME }
    });

  const signIn = async (email: string, ip: string, ua: string) => {
    const res = await fetch(`${server.url}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip, 'User-Agent': ua },
      body: JSON.stringify({ email, password: PASSWORD })
    });

    expect(res.status).toBe(200);

    return { cookie: res.headers.get('set-cookie')!.split(';')[0]!, ip, ua };
  };

  const sessionsOf = async (userId: string, as: { cookie: string; ip: string }) => {
    const res = await request(`/api/admin/users/${userId}`, as);

    expect(res.status).toBe(200);

    return ((await res.json()) as AdminUserResponse).sessions;
  };

  beforeAll(async () => {
    server = await startTestServer();

    const hash = await Bun.password.hash(PASSWORD);

    for (const [person, superAdmin] of [
      [admin, true],
      [user, false]
    ] as const) {
      await sql`
        INSERT INTO users (id, email, password, first_name, last_name, is_super_admin)
        VALUES (${person.id}, ${person.email}, ${hash}, 'Test', 'Sessions', ${superAdmin})
      `;
    }
  });

  afterAll(async () => {
    await server?.stop();
    await sql`DELETE FROM admin_audit_log WHERE user_id = ${admin.id}`;
    await sql`DELETE FROM users WHERE id IN ${sql([admin.id, user.id])}`;
  });

  test('lists each device with its address, follows a new address, and signs out one device', async () => {
    const phone = await signIn(user.email, '203.0.113.5', IPHONE);
    const laptop = await signIn(user.email, '198.51.100.7', MAC_CHROME);
    const me = await signIn(admin.email, '192.0.2.1', MAC_CHROME);

    let sessions = await sessionsOf(user.id, me);

    expect(
      sessions
        .map(({ device, ip, current }) => ({ device, ip, current }))
        .toSorted((a, b) => a.ip!.localeCompare(b.ip!))
    ).toEqual([
      { device: 'Chrome on Mac', ip: '198.51.100.7', current: false },
      { device: 'Safari on iPhone', ip: '203.0.113.5', current: false }
    ]);
    // The key isn't the session id, which is the cookie.
    expect(sessions.some((session) => phone.cookie.endsWith(session.key) || laptop.cookie.includes(session.key))).toBe(
      false
    );

    // A new address replaces the old one and clears the location, which was for the old one.
    await sql`UPDATE sessions SET location = 'Old City' WHERE user_id = ${user.id} AND ip = '203.0.113.5'`;
    expect((await request('/api/session', { ...phone, ip: '203.0.113.99' })).status).toBe(200);
    sessions = await sessionsOf(user.id, me);

    const moved = sessions.find((session) => session.device === 'Safari on iPhone')!;

    expect(moved).toMatchObject({ ip: '203.0.113.99', location: null });

    // Sign out the laptop: it's signed out, the phone isn't, and a second try finds nothing.
    const laptopKey = sessions.find((session) => session.device === 'Chrome on Mac')!.key;
    const signOut = () => request(`/api/admin/users/${user.id}/sessions/${laptopKey}/sign-out`, me, 'POST');

    expect((await signOut()).status).toBe(200);
    expect((await request('/api/session', laptop)).status).toBe(401);
    expect((await request('/api/session', phone, 'GET')).status).toBe(200);
    expect((await sessionsOf(user.id, me)).map((session) => session.key)).toEqual([moved.key]);
    expect((await signOut()).status).toBe(404);

    const [entry]: { details: { device: string; ip: string } }[] = await sql`
      SELECT details FROM admin_audit_log WHERE user_id = ${admin.id} AND action = 'user.sign_out_session'
    `;

    expect(entry?.details).toMatchObject({ device: 'Chrome on Mac', ip: '198.51.100.7' });
  });

  test("an admin's own session is marked as this device, and only super admins see sessions", async () => {
    const me = await signIn(admin.email, '192.0.2.2', MAC_CHROME);
    const sessions = await sessionsOf(admin.id, me);

    expect(sessions.filter((session) => session.current).map((session) => session.ip)).toEqual(['192.0.2.2']);

    const someone = await signIn(user.email, '203.0.113.6', IPHONE);

    expect((await request(`/api/admin/users/${user.id}`, someone)).status).toBe(403);
    expect(
      (await request(`/api/admin/users/${admin.id}/sessions/${sessions[0]!.key}/sign-out`, someone, 'POST')).status
    ).toBe(403);
  });
});
