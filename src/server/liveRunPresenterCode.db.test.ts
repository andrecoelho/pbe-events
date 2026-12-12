// Presenter codes (#117): /join with an event's presenter code opens its presenter screen without signing in, on any
// number of devices; owners and admins still open it signed in. See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { joinTeam, LiveClient } from '@/server/testing/liveClient';
import { openLiveRun, type LiveRun } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import { SESSION_ENDED_CLOSE_CODE } from '@/types';

describe.skipIf(!hasLocalDatabase)('live run: presenter code', () => {
  let server: TestServer;
  let run: LiveRun | undefined;
  const extra: LiveClient[] = [];

  beforeAll(async () => {
    server = await startTestServer();
  });

  afterAll(async () => {
    await server?.stop();
  });

  afterEach(async () => {
    for (const client of extra.splice(0)) client.close();
    await run?.close();
    run = undefined;
  });

  const presenterCode = async (live: LiveRun) =>
    (await live.owner.get(`/api/events/${live.event.id}/overview`)).data.presenterCode as string;

  const connectPresenter = async (eventId: string, cookie: string | null) => {
    const client = await LiveClient.connect(server.url, 'presenter', { eventId, cookie });

    extra.push(client);

    return client;
  };

  test('joining with the presenter code opens presenter screens on several devices, without signing in', async () => {
    run = await openLiveRun(server.url, { teams: 1 });
    const code = await presenterCode(run);

    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);

    // Typed with a dash and in lower case, as people do.
    const first = await joinTeam(server.url, `${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase());
    const second = await joinTeam(server.url, code);

    expect(first.status).toBe(200);
    expect(first.data).toEqual({ kind: 'presenter', event: { id: run.event.id, name: expect.any(String) } });
    expect(first.cookie).toBe(`presenterCode=${code}`);

    const screens = await Promise.all([
      connectPresenter(run.event.id, first.cookie),
      connectPresenter(run.event.id, second.cookie)
    ]);

    await run.host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });

    for (const screen of screens) {
      await screen.waitFor('RUN_STATUS', (m) => m.status === 'in_progress');
    }

    // Each screen is its own row on the Connections page, the signed-in admin's one too.
    const detail = await run.owner.get(`/api/admin/events/${run.event.id}`);
    const presenters = detail.data.live.connections.filter((c: { role: string }) => c.role === 'presenter');

    expect(presenters).toHaveLength(3);
    expect(presenters.filter((c: { userId: string | null }) => c.userId === null)).toHaveLength(2);
  });

  test('a presenter code opens only its own event, and a made-up one nothing', async () => {
    run = await openLiveRun(server.url, { teams: 1 });
    const other = await openLiveRun(server.url, { teams: 1 });

    try {
      const joined = await joinTeam(server.url, await presenterCode(other));
      const wrong = await connectPresenter(run.event.id, joined.cookie);

      expect(await wrong.waitFor('CONNECTION_ERROR')).toMatchObject({ message: 'Presenter permission denied' });

      const forged = await connectPresenter(run.event.id, 'presenterCode=ABCDEF');
      expect(await forged.waitFor('CONNECTION_ERROR')).toMatchObject({ message: 'Presenter permission denied' });

      const signedOut = await connectPresenter(run.event.id, null);
      expect(await signedOut.waitFor('CONNECTION_ERROR')).toMatchObject({ message: 'Unauthorized' });
    } finally {
      await other.close();
    }
  });

  test('a new presenter code closes screens opened with the old one; signed-in presenters stay', async () => {
    run = await openLiveRun(server.url, { teams: 1 });
    const old = await presenterCode(run);
    const joined = await joinTeam(server.url, old);
    const screen = await connectPresenter(run.event.id, joined.cookie);

    await screen.waitFor('ACTIVE_ITEM');

    const renewed = await run.owner.post(`/api/events/${run.event.id}/presenter-code`);

    expect(renewed.status).toBe(200);
    expect(renewed.data.presenterCode).not.toBe(old);
    expect((await screen.closed).code).toBe(SESSION_ENDED_CLOSE_CODE);

    // The old code no longer joins or connects; the signed-in admin's presenter screen is still open.
    expect((await joinTeam(server.url, old)).status).toBe(404);
    const again = await connectPresenter(run.event.id, joined.cookie);
    expect(await again.waitFor('CONNECTION_ERROR')).toMatchObject({ message: 'Presenter permission denied' });

    await run.host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await run.presenter.waitFor('RUN_STATUS', (m) => m.status === 'in_progress');

    // Only owners and admins make a new code.
    expect((await run.judgeApi.post(`/api/events/${run.event.id}/presenter-code`)).status).toBe(403);
  });

  test('the presenter page opens signed out only with the event’s current code', async () => {
    run = await openLiveRun(server.url, { teams: 1 });
    const code = await presenterCode(run);
    const page = (cookie?: string, eventId = run!.event.id) =>
      fetch(`${server.url}/event-run/presenter?eventId=${eventId}`, {
        redirect: 'manual',
        headers: cookie ? { Cookie: cookie } : {}
      });

    // Signed in as an owner or admin, as before: no code needed.
    const signedIn = await page(run.admin.cookie!);
    expect(signedIn.status).toBe(200);

    const withCode = await page(`presenterCode=${code}`);
    expect(withCode.status).toBe(200);

    const stale = await page('presenterCode=ABCDEF');
    expect(stale.status).toBe(302);
    expect(stale.headers.get('location')).toEndWith('/join');
  });
});
