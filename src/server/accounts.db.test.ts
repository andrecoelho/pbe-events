// Signing up confirms the email with a code and signs the new account in (#20, #73), a forgotten password is reset
// with an emailed link (#20), and signing in, signing up and changing a password are rate-limited (#77). Runs the
// real server (testing/testServer.ts) against a local database; it prints emails instead of sending them.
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

  const post = (path: string, body: unknown, ip = nextIp()) =>
    fetch(`${server.url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip },
      body: JSON.stringify(body)
    });

  // The emails the server printed to the address, oldest first.
  const emailsTo = (address: string) =>
    server
      .output()
      .split(/^(?=Email to )/m)
      .filter((block) => block.startsWith(`Email to ${address} `));

  const lastCode = (address: string) =>
    emailsTo(address)
      .at(-1)
      ?.match(/: (\d{6}) is your PBE Events code/)?.[1];

  const requestCode = (address: string, ip = nextIp()) => post('/api/signup/code', { email: address }, ip);

  const submitSignup = (address: string, code: string | undefined, ip = nextIp()) => {
    const form = new FormData();
    form.append('email', address);
    form.append('firstName', 'Test');
    form.append('lastName', 'Accounts');
    form.append('password', PASSWORD);
    if (code !== undefined) form.append('code', code);

    return fetch(`${server.url}/api/signup`, { method: 'POST', body: form, headers: { 'X-Real-IP': ip } });
  };

  // Asks for a code and signs up with it; the code request's response if that fails.
  const signUp = async (address: string, ip = nextIp()) => {
    const sent = await requestCode(address, ip);

    if (!sent.ok) return sent;

    return submitSignup(address, lastCode(address), ip);
  };

  const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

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
    await sql`DELETE FROM signup_codes WHERE email LIKE ${`%-${key}@example.com`}`;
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

  test('signing up needs the code emailed to the address', async () => {
    const address = email('confirm');

    expect((await submitSignup(address, undefined)).status).toBe(400);
    expect(await errorOf(await submitSignup(address, '123456'))).toMatch(/expired/);

    expect((await requestCode(address)).status).toBe(200);

    const code = lastCode(address)!;
    const wrong = code === '000000' ? '111111' : '000000';

    expect(code).toMatch(/^\d{6}$/);
    expect(await errorOf(await submitSignup(address, wrong))).toMatch(/isn’t right/);
    expect((await submitSignup(address, code)).status).toBe(200);

    // The code is used up, and the email is now taken.
    expect(await errorOf(await requestCode(address))).toBe('Email is already in use');
  });

  test('a new code replaces the old one, and 5 wrong tries use a code up', async () => {
    const address = email('tries');

    await requestCode(address);
    const first = lastCode(address)!;
    await requestCode(address);
    const second = lastCode(address)!;

    if (first !== second) {
      expect(await errorOf(await submitSignup(address, first))).toMatch(/isn’t right/);
    }

    const wrong = second === '000000' ? '111111' : '000000';

    for (let i = 0; i < 3; i++) {
      expect(await errorOf(await submitSignup(address, wrong))).toMatch(/isn’t right/);
    }

    // The 5th wrong try (counting the first code's above when it was different) removes the code.
    if (first === second) await submitSignup(address, wrong);
    expect(await errorOf(await submitSignup(address, wrong))).toMatch(/Too many wrong codes/);
    expect(await errorOf(await submitSignup(address, second))).toMatch(/expired/);
  });

  test('one email gets 5 signup codes an hour', async () => {
    const address = email('flooded');

    for (let i = 0; i < 5; i++) {
      expect((await requestCode(address)).status).toBe(200);
    }

    expect((await requestCode(address)).status).toBe(429);
  });

  test('a forgotten password is reset with an emailed link', async () => {
    const address = email('forgot');

    expect((await signUp(address)).status).toBe(200);

    // Any case finds the account.
    expect((await post('/api/password-reset/request', { email: address.toUpperCase() })).status).toBe(200);

    let link: string | undefined;

    for (let i = 0; i < 100 && !link; i++) {
      link = emailsTo(address)
        .find((block) => block.includes('Reset your PBE Events password'))
        ?.match(/http:\/\/\S+\/reset-password\/(\S+)/)?.[0];

      if (!link) await Bun.sleep(20);
    }

    expect(link).toStartWith(`${server.url}/reset-password/`);

    const token = link!.split('/').at(-1);

    expect((await post('/api/password-reset', { token, password: 'a-new-password' })).status).toBe(200);
    expect((await signIn(address, 'a-new-password')).status).toBe(200);
    expect((await post('/api/password-reset', { token, password: 'another-password' })).status).toBe(400);
  });

  test('a reset request answers the same for an unknown email, and sends nothing', async () => {
    const address = `nobody-reset-${key}@example.com`;
    const res = await post('/api/password-reset/request', { email: address });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    await Bun.sleep(100);
    expect(emailsTo(address)).toEqual([]);
  });

  test('one email gets 3 reset links an hour', async () => {
    const address = `limited-reset-${key}@example.com`;

    for (let i = 0; i < 3; i++) {
      expect((await post('/api/password-reset/request', { email: address })).status).toBe(200);
    }

    expect((await post('/api/password-reset/request', { email: address })).status).toBe(429);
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
