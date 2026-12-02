// One controlling host (#93): the first host device to connect controls the run; the others observe and can take
// control. See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { LiveClient } from '@/server/testing/liveClient';
import { openLiveRun, type LiveRun } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';

const OBSERVER_REFUSAL = 'Another device is in control of the run. Take control to run it from this one.';

describe.skipIf(!hasLocalDatabase)('live run: hosts', () => {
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

  // The run with its owner's host device in control, and a second host device (the admin's) observing.
  const openWithObserver = async () => {
    run = await openLiveRun(server.url, { teams: 1 });
    const observer = await LiveClient.connect(server.url, 'host', { eventId: run.event.id, cookie: run.admin.cookie! });

    extra.push(observer);
    await observer.waitFor('ACTIVE_ITEM');

    return { ...run, observer };
  };

  const hostId = async (client: LiveClient) => (await client.waitFor('HOST_CONTROL')).hostId;

  test('the first host device controls the run; the next one observes and is told who is in control', async () => {
    const { host, observer } = await openWithObserver();
    const hostControl = await host.waitFor('HOST_CONTROL');
    const observerControl = await observer.waitFor('HOST_CONTROL');

    expect(hostControl.controller).toMatchObject({ hostId: hostControl.hostId, name: expect.any(String) });
    expect(hostControl.controller!.name).not.toBe('');
    expect(observerControl.hostId).not.toBe(hostControl.hostId);
    expect(observerControl.controller).toEqual(hostControl.controller);
  });

  test('an observer’s run controls, settings and away resets are refused and change nothing', async () => {
    const { host, observer, presenter, event } = await openWithObserver();
    const teamId = event.teams[0]!.id;
    const questionId = event.questionIds[0]!;

    const presenterSeen = presenter.messages.length;
    const hostSeen = host.messages.length;

    for (const message of [
      { type: 'UPDATE_RUN_STATUS', status: 'in_progress' },
      { type: 'UPDATE_SETTINGS', settings: { autoLock: false } },
      { type: 'SET_ACTIVE_ITEM', item: { type: 'slide', id: 'x' } },
      { type: 'START_PAUSE_TIMER', seconds: 60 },
      { type: 'REMOVE_PAUSE_TIMER' },
      { type: 'PAUSE_PAUSE_TIMER' },
      { type: 'RESUME_PAUSE_TIMER' },
      { type: 'REPLACE_PAUSE_SLIDE' },
      { type: 'SET_QUESTION_LOCKED', questionId, locked: true },
      { type: 'START_TIMER' },
      { type: 'REMOVE_TIMER' },
      { type: 'PAUSE_TIMER' },
      { type: 'END_TIMER' },
      { type: 'RESUME_TIMER' },
      { type: 'RELEASE_TEAM_DEVICE', teamId },
      { type: 'RENEW_JOIN_CODE', teamId },
      { type: 'RESET_AWAY', teamId }
    ]) {
      expect(await observer.send(message)).toMatchObject({ ok: false, error: OBSERVER_REFUSAL });
    }

    await presenter.sync();
    await host.sync();
    expect(presenter.messages.slice(presenterSeen)).toEqual([]);
    expect(host.messages.slice(hostSeen)).toEqual([]);

    // PING still works, and the host in control is not affected.
    await observer.ok({ type: 'PING' });
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await presenter.waitFor('RUN_STATUS', (m) => m.status === 'in_progress');
  });

  test('Take control makes the observer the controller; the old controller becomes an observer and is told', async () => {
    const { host, observer, presenter } = await openWithObserver();
    const hostHostId = await hostId(host);
    const observerHostId = await hostId(observer);

    host.mark();
    observer.mark();
    await observer.ok({ type: 'TAKE_CONTROL' });

    const told = await host.waitFor('HOST_CONTROL');
    expect(told.hostId).toBe(hostHostId);
    expect(told.controller?.hostId).toBe(observerHostId);
    expect((await observer.waitFor('HOST_CONTROL')).controller?.hostId).toBe(observerHostId);

    await observer.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await presenter.waitFor('RUN_STATUS', (m) => m.status === 'in_progress');
    expect(await host.send({ type: 'UPDATE_RUN_STATUS', status: 'paused' })).toMatchObject({
      ok: false,
      error: OBSERVER_REFUSAL
    });

    // Taking it back works the same way; taking control when already in control changes nothing.
    await host.ok({ type: 'TAKE_CONTROL' });
    await observer.waitFor('HOST_CONTROL', (m) => m.controller?.hostId === hostHostId);
    const seen = observer.messages.length;
    await host.ok({ type: 'TAKE_CONTROL' });
    await observer.sync();
    expect(observer.messages.slice(seen)).toEqual([]);
  });

  test('when the controller disconnects nobody controls; an observer can take over, and a new device observes', async () => {
    const { host, observer, admin, event } = await openWithObserver();
    const observerHostId = await hostId(observer);

    observer.mark();
    host.close();

    expect((await observer.waitFor('HOST_CONTROL')).controller).toBeNull();
    expect(await observer.send({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' })).toMatchObject({ ok: false });

    await observer.ok({ type: 'TAKE_CONTROL' });
    await observer.waitFor('HOST_CONTROL', (m) => m.controller?.hostId === observerHostId);
    await observer.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });

    // The controller's device comes back: it observes now.
    const back = await LiveClient.connect(server.url, 'host', { eventId: event.id, cookie: admin.cookie! });
    extra.push(back);
    const control = await back.waitFor('HOST_CONTROL');
    expect(control.controller?.hostId).toBe(observerHostId);
    expect(control.hostId).not.toBe(observerHostId);
  });

  test('with nobody in control, the next host device to connect takes it', async () => {
    const { host, observer, event, owner } = await openWithObserver();

    observer.mark();
    host.close();
    await observer.waitFor('HOST_CONTROL', (m) => m.controller === null);

    const back = await LiveClient.connect(server.url, 'host', { eventId: event.id, cookie: owner.cookie! });
    extra.push(back);
    const control = await back.waitFor('HOST_CONTROL');
    expect(control.controller?.hostId).toBe(control.hostId);
    expect((await observer.waitFor('HOST_CONTROL', (m) => m.controller !== null)).controller?.hostId).toBe(
      control.hostId
    );
  });
});
