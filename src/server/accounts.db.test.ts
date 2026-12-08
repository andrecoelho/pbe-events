// Signing up signs the new account in (#73), and signing in, signing up and changing a password are rate-limited
// (#77). Runs the real server (testing/testServer.ts) against a local database.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { startTestServer, type TestServer } from '@/server/testing/testServer';

const PASSWORD = 'test-password';

describe.skipIf(!hasLocalDatabase)('accounts', () => {
  let server: TestServer;
  const key = Bun.randomUUIDv7();
  const emails: string[] = [];
  const email = (name: string) => {
    const address = `accounts-${name}-${key}@example.com`;
    emails.push(address);
    return address;
  };

  // A different address for each call, unless one is given.
  let ipCount = 0;
  const nextIp = () => `192.0.2.${++ipCount % 250}`;

  const signUp = (address: string, ip = nextIp()) => {
    const form = new FormData();
    form.append('email', address);
    form.append('firstName', 'Test');
    form.append('lastName', 'Accounts');
    form.append('password', PASSWORD);

    return fetch(`${server.url}/api/signup`, { method: 'POST', body: form, headers: { 'X-Real-IP': ip } });
  };

  const signIn = (address: string, password: string, ip = nextIp()) =>
    fetch(`${server.url}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip },
      body: JSON.stringify({ email: address, password })
    });

  beforeAll(async () => {
    server = await startTestServer();
  });

  afterAll(async () => {
    await server?.stop();
    await sql`DELETE FROM users WHERE email IN ${sql(emails)}`;
  });

  test('signing up signs the new account in', async () => {
    const address = email('new');
    const res = await signUp(address);

    expect(res.status).toBe(200);

    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const session = await fetch(`${server.url}/api/session`, { headers: { Cookie: cookie } });

    expect(session.status).toBe(200);
    expect(((await session.json()) as { user: { email: string } }).user.email).toBe(address);
  });

  test('an account takes 10 sign-in attempts in 15 minutes, from any address', async () => {
    const address = email('guessed');

    expect((await signUp(address)).status).toBe(200);

    for (let i = 0; i < 10; i++) {
      expect((await signIn(address, `wrong-${i}`)).status).toBe(401);
    }

    const blocked = await signIn(address, PASSWORD);

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
    expect(((await blocked.json()) as { error: string }).error).toMatch(/Try again in \d+ minutes/);

    // Other accounts can still sign in.
    const other = email('other');

    expect((await signUp(other)).status).toBe(200);
    expect((await signIn(other, PASSWORD)).status).toBe(200);
  });

  test('one address takes 20 sign-in attempts a minute', async () => {
    const ip = '198.51.100.20';

    for (let i = 0; i < 20; i++) {
      expect((await signIn(`nobody-${i}-${key}@example.com`, PASSWORD, ip)).status).toBe(401);
    }

    expect((await signIn(`nobody-${key}@example.com`, PASSWORD, ip)).status).toBe(429);
  });

  test('one address takes 10 signups an hour', async () => {
    const ip = '198.51.100.30';

    for (let i = 0; i < 10; i++) {
      expect((await signUp(email(`bulk-${i}`), ip)).status).toBe(200);
    }

    expect((await signUp(email('bulk-extra'), ip)).status).toBe(429);
  });

  test('an account takes 10 password-change attempts in 15 minutes', async () => {
    const cookie = (await signUp(email('changer'))).headers.get('set-cookie')!.split(';')[0]!;
    const change = () =>
      fetch(`${server.url}/api/users/me/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Real-IP': nextIp() },
        body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'new-password' })
      });

    for (let i = 0; i < 10; i++) {
      expect((await change()).status).toBe(400);
    }

    expect((await change()).status).toBe(429);
  });
});
