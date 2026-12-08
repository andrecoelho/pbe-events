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
      ?.match(/: (\d{6}) is your Run PBE code/)?.[1];

  const requestCode = (address: string, ip = nextIp(), resend = false) =>
    post('/api/signup/code', { email: address, resend }, ip);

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
    await sql`DELETE FROM email_codes WHERE email LIKE ${`%-${key}@example.com`}`;
  });

  test('signing up signs the new account in', async () => {
    const address = email('new');
    const res = await signUp(address);

    expect(res.status).toBe(200);

    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const session = await fetch(`${server.url}/api/session`, { headers: { Cookie: cookie } });

    expect(session.status).toBe(200);
    const { user } = (await session.json()) as { user: { email: string; emailVerified: boolean } };

    expect(user.email).toBe(address);
    // The code proved the address.
    expect(user.emailVerified).toBe(true);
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
    await requestCode(address, nextIp(), true);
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
      expect((await requestCode(address, nextIp(), true)).status).toBe(200);
    }

    expect((await requestCode(address, nextIp(), true)).status).toBe(429);
  });

  test('asking again reopens the code that still works instead of sending another', async () => {
    const address = email('again');
    const first = (await (await requestCode(address)).json()) as { sentAt: string; sent: boolean };
    const again = (await (await requestCode(address)).json()) as { sentAt: string; sent: boolean };

    expect(first.sent).toBe(true);
    expect(again).toEqual({ sentAt: first.sentAt, sent: false });
    expect(emailsTo(address)).toHaveLength(1);

    // Asking for a new code does send one.
    expect(((await (await requestCode(address, nextIp(), true)).json()) as { sent: boolean }).sent).toBe(true);
    expect(emailsTo(address)).toHaveLength(2);
  });

  test('no code goes to an address that can’t receive mail', async () => {
    const res = await requestCode(`typo-${key}@gmail.invalid`);

    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/can’t receive email/);
  });

  test('a forgotten password is reset with an emailed link', async () => {
    const address = email('forgot');

    expect((await signUp(address)).status).toBe(200);

    // Any case finds the account.
    expect((await post('/api/password-reset/request', { email: address.toUpperCase() })).status).toBe(200);

    let link: string | undefined;

    for (let i = 0; i < 100 && !link; i++) {
      link = emailsTo(address)
        .find((block) => block.includes('Reset your Run PBE password'))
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

  // Signed in: the session's cookie, and the account made unconfirmed like the accounts from before #20.
  const unconfirmedAccount = async (name: string) => {
    const address = email(name);
    const res = await signUp(address);
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;

    await sql`UPDATE users SET email_verified_at = NULL WHERE email = ${address}`;

    return { address, cookie };
  };

  const asUser = (cookie: string, path: string, body: unknown, method = 'POST') =>
    fetch(`${server.url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Real-IP': nextIp() },
      body: JSON.stringify(body)
    });

  const sessionUser = async (cookie: string) =>
    (
      (await (await fetch(`${server.url}/api/session`, { headers: { Cookie: cookie } })).json()) as {
        user: { email: string; emailVerified: boolean };
      }
    ).user;

  test('a signed-in account confirms its email with a code', async () => {
    const { address, cookie } = await unconfirmedAccount('later');

    expect((await sessionUser(cookie)).emailVerified).toBe(false);
    expect((await asUser(cookie, '/api/users/me/email/code', { email: address })).status).toBe(200);

    const wrong = lastCode(address) === '000000' ? '111111' : '000000';

    expect((await asUser(cookie, '/api/users/me/email', { email: address, code: wrong })).status).toBe(400);
    expect((await sessionUser(cookie)).emailVerified).toBe(false);

    const res = await asUser(cookie, '/api/users/me/email', { email: address, code: lastCode(address) });

    expect(res.status).toBe(200);
    expect(await sessionUser(cookie)).toMatchObject({ email: address, emailVerified: true });
  });

  test('changing the email takes a code sent to the new one, and tells the old one', async () => {
    const { address, cookie } = await unconfirmedAccount('mover');
    const newAddress = email('moved');

    // Settings can no longer change it directly.
    await asUser(cookie, '/api/users/me', { email: newAddress, firstName: 'Moved' }, 'PATCH');
    expect((await sessionUser(cookie)).email).toBe(address);

    expect((await asUser(cookie, '/api/users/me/email/code', { email: newAddress })).status).toBe(200);
    expect(emailsTo(address)).toHaveLength(1); // only the signup code

    const res = await asUser(cookie, '/api/users/me/email', { email: newAddress, code: lastCode(newAddress) });

    expect(res.status).toBe(200);
    expect(await sessionUser(cookie)).toMatchObject({ email: newAddress, emailVerified: true });

    let notice: string | undefined;

    for (let i = 0; i < 100 && !notice; i++) {
      notice = emailsTo(address).find((block) => block.includes('Your Run PBE email was changed'));
      if (!notice) await Bun.sleep(20);
    }

    expect(notice).toContain(newAddress);
  });

  test('the email can’t change to one another account uses', async () => {
    const { cookie } = await unconfirmedAccount('taker');
    const taken = email('taken');

    await signUp(taken);

    const res = await asUser(cookie, '/api/users/me/email/code', { email: taken });

    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe('Email is already in use');
  });

  test('an emailed reset link confirms the email; an admin changing it unconfirms it', async () => {
    const { address } = await unconfirmedAccount('resetter');

    await post('/api/password-reset/request', { email: address });

    let token: string | undefined;

    for (let i = 0; i < 100 && !token; i++) {
      token = emailsTo(address)
        .find((block) => block.includes('Reset your Run PBE password'))
        ?.match(/\/reset-password\/(\S+)/)?.[1];
      if (!token) await Bun.sleep(20);
    }

    expect((await post('/api/password-reset', { token, password: 'reset-password' })).status).toBe(200);

    const verified = async () =>
      (
        (await sql`SELECT email_verified_at FROM users WHERE email = ${address}`)[0] as {
          email_verified_at: Date | null;
        }
      ).email_verified_at;

    expect(await verified()).not.toBeNull();

    const { id } = ((await sql`SELECT id FROM users WHERE email = ${address}`) as { id: string }[])[0]!;
    const { updateUserDetails } = await import('@/server/services/adminUsers');

    // The same email keeps it; a different one clears it.
    await updateUserDetails(id, { email: address, firstName: 'Re', lastName: 'Named' });
    expect(await verified()).not.toBeNull();

    const typed = email('admin-typed');

    await updateUserDetails(id, { email: typed, firstName: 'Re', lastName: 'Named' });
    expect(
      ((await sql`SELECT email_verified_at FROM users WHERE id = ${id}`)[0] as { email_verified_at: Date | null })
        .email_verified_at
    ).toBeNull();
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
