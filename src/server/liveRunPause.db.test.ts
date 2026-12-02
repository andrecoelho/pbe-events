// Pausing a live run (#25): the question's timer stops and answers are refused; the pause message, edited any time,
// with its own countdown the host starts, pauses and removes; pause slides that pause the run, can be replaced by the
// message, and resume to the next item; slides edited on the Questions page. See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { isItem, openLiveRun, promptItem, type LiveRun, type LiveRunOptions } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import type { LiveClient } from '@/server/testing/liveClient';

// Time the messages take, in the deadlines compared below.
const SLACK_MS = 1500;

describe.skipIf(!hasLocalDatabase)('live run: pause', () => {
  let server: TestServer;
  let run: LiveRun | undefined;

  beforeAll(async () => {
    server = await startTestServer();
  });

  afterAll(async () => {
    await server?.stop();
  });

  afterEach(async () => {
    await run?.close();
    run = undefined;
  });

  const open = async (options: LiveRunOptions = {}) => (run = await openLiveRun(server.url, options));

  const setStatus = async (host: LiveClient, status: 'in_progress' | 'paused') => {
    await host.ok({ type: 'UPDATE_RUN_STATUS', status });
  };

  test('pausing stops the question’s timer and refuses answers; resuming gives every page the same deadline', async () => {
    const { host, presenter, teams, event, openQuestion } = await open({ teams: 1, seconds: 30 });
    const team = teams[0]!;
    const q1 = event.questionIds[0]!;

    await setStatus(host, 'in_progress');
    await openQuestion(1);
    await team.waitFor(
      'ACTIVE_ITEM',
      isItem(q1, 'prompt', (i) => 'endsAt' in i && i.endsAt !== null)
    );

    await setStatus(host, 'paused');
    await team.waitFor('RUN_STATUS', (m) => m.status === 'paused');
    const paused = (
      await presenter.waitFor(
        'ACTIVE_ITEM',
        isItem(q1, 'prompt', (i) => 'pausedMs' in i && i.pausedMs !== null)
      )
    ).activeItem as { endsAt: number | null; pausedMs: number };
    expect(paused.endsAt).toBeNull();
    expect(paused.pausedMs).toBeGreaterThan(25_000);

    // Teams can't answer while paused: they see the pause message, not the question.
    expect(await team.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).toMatchObject({
      ok: false,
      error: 'The event is paused: your answer wasn’t saved.'
    });

    // From here on, only the resumed timer counts (the one before pausing matches too).
    team.mark();
    presenter.mark();
    const resumedAt = Date.now();
    await setStatus(host, 'in_progress');
    const running = isItem(q1, 'prompt', (i) => 'endsAt' in i && i.endsAt !== null && i.pausedMs === null);
    await team.waitFor('ACTIVE_ITEM', running);
    await presenter.waitFor('ACTIVE_ITEM', running);
    const endsAt = promptItem(team).endsAt!;

    expect(promptItem(presenter).endsAt).toBe(endsAt);
    expect(Math.abs(endsAt - (resumedAt + paused.pausedMs))).toBeLessThan(SLACK_MS);
    expect((await team.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
  });

  test('the pause message: on every page, edited any time, with a countdown the host starts, pauses and removes', async () => {
    const { host, presenter, teams } = await open({ teams: 1 });
    const team = teams[0]!;

    // Every page gets it on connect: the default message, no countdown.
    for (const client of [host, presenter, team]) {
      expect(client.latest('PAUSE')!.pause).toEqual({
        message: 'The event is paused.',
        endsAt: null,
        pausedMs: null,
        replaced: false
      });
    }

    // Saved while not paused: every page gets the new message.
    await host.ok({ type: 'UPDATE_SETTINGS', settings: { pauseMessage: 'Technical difficulties' } });
    await team.waitFor('PAUSE', (m) => m.pause.message === 'Technical difficulties');
    await presenter.waitFor('PAUSE', (m) => m.pause.message === 'Technical difficulties');
    expect(await host.send({ type: 'UPDATE_SETTINGS', settings: { pauseMessage: '   ' } })).toMatchObject({
      ok: false
    });

    // Its countdown only runs while the event is paused.
    expect(await host.send({ type: 'START_PAUSE_TIMER', seconds: 60 })).toMatchObject({
      ok: false,
      error: 'The event isn’t paused.'
    });

    await setStatus(host, 'in_progress');
    await setStatus(host, 'paused');

    const startedAt = Date.now();
    await host.ok({ type: 'START_PAUSE_TIMER', seconds: 60 });
    const started = (await team.waitFor('PAUSE', (m) => m.pause.endsAt !== null)).pause;
    expect(Math.abs(started.endsAt! - (startedAt + 60_000))).toBeLessThan(SLACK_MS);
    expect((await presenter.waitFor('PAUSE', (m) => m.pause.endsAt !== null)).pause.endsAt).toBe(started.endsAt);

    // Paused, it keeps the time left; resumed, it counts down from there.
    await host.ok({ type: 'PAUSE_PAUSE_TIMER' });
    const held = (await team.waitFor('PAUSE', (m) => m.pause.pausedMs !== null)).pause;
    expect(held.endsAt).toBeNull();
    expect(held.pausedMs).toBeGreaterThan(55_000);
    expect(await host.send({ type: 'PAUSE_PAUSE_TIMER' })).toMatchObject({ ok: false });

    team.mark();
    await host.ok({ type: 'RESUME_PAUSE_TIMER' });
    const resumed = (await team.waitFor('PAUSE', (m) => m.pause.endsAt !== null)).pause;
    expect(resumed.pausedMs).toBeNull();
    expect(resumed.endsAt! - Date.now()).toBeLessThanOrEqual(held.pausedMs!);

    team.mark();
    await host.ok({ type: 'REMOVE_PAUSE_TIMER' });
    expect((await team.waitFor('PAUSE')).pause).toMatchObject({ endsAt: null, pausedMs: null });

    // Resuming the event clears a countdown left running.
    await host.ok({ type: 'START_PAUSE_TIMER', seconds: 30 });
    await team.waitFor('PAUSE', (m) => m.pause.endsAt !== null);
    team.mark();
    await setStatus(host, 'in_progress');
    expect((await team.waitFor('PAUSE')).pause).toEqual({
      message: 'Technical difficulties',
      endsAt: null,
      pausedMs: null,
      replaced: false
    });
  });

  test('a pause slide pauses the run with its countdown; replaced by the message; resuming goes to the next item', async () => {
    const { host, presenter, teams, event, show } = await open({ teams: 1, pauseBefore: 2, pauseSeconds: 120 });
    const team = teams[0]!;

    await setStatus(host, 'in_progress');
    await show({ type: 'question', id: event.questionIds[0]!, phase: 'answer' });

    const shownAt = Date.now();
    await show({ type: 'slide', id: event.pauseSlideId! });
    await team.waitFor('RUN_STATUS', (m) => m.status === 'paused');
    const slide = (await presenter.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'pause')).activeItem;
    expect(slide).toMatchObject({ type: 'pause', id: event.pauseSlideId, number: 4, seconds: 120 });
    expect(Math.abs((slide as { endsAt: number }).endsAt - (shownAt + 120_000))).toBeLessThan(SLACK_MS);
    expect(team.latest('ACTIVE_ITEM')!.activeItem).toMatchObject({ type: 'pause', content: expect.any(String) });

    // The message's countdown waits until the slide is replaced by the message.
    expect(await host.send({ type: 'START_PAUSE_TIMER', seconds: 60 })).toMatchObject({
      ok: false,
      error: 'The pause slide is on screen. Replace it with the pause message first.'
    });

    await host.ok({ type: 'REPLACE_PAUSE_SLIDE' });
    await team.waitFor('PAUSE', (m) => m.pause.replaced);
    await host.ok({ type: 'START_PAUSE_TIMER', seconds: 60 });
    await presenter.waitFor('PAUSE', (m) => m.pause.replaced && m.pause.endsAt !== null);

    // Resuming goes on to the item after the pause slide (the "get ready" slide), with the pause cleared.
    team.mark();
    await setStatus(host, 'in_progress');
    const next = await team.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'slide');
    expect(next.activeItem).toMatchObject({ id: event.readySlideId });
    expect((await team.waitFor('PAUSE')).pause).toMatchObject({ endsAt: null, pausedMs: null, replaced: false });
    await team.sync();
    expect(team.latest('RUN_STATUS')!.status).toBe('in_progress');

    // Going back to the pause slide pauses again; a pause slide counts as a slide for REPLACE only while paused.
    await show({ type: 'slide', id: event.pauseSlideId! });
    await team.waitFor('RUN_STATUS', (m) => m.status === 'paused');
    await setStatus(host, 'in_progress');
    await team.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'slide' && m.activeItem.id === event.readySlideId);
    expect(await host.send({ type: 'REPLACE_PAUSE_SLIDE' })).toMatchObject({
      ok: false,
      error: 'There’s no pause slide on screen.'
    });
  });

  test('a pause slide with no countdown; showing it before the run starts leaves the run as it is', async () => {
    const { host, presenter, event, show } = await open({ teams: 0, pauseBefore: 3, pauseSeconds: 0 });

    await show({ type: 'slide', id: event.pauseSlideId! });
    expect((await presenter.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'pause')).activeItem).toMatchObject({
      seconds: 0,
      endsAt: null
    });
    await presenter.sync();
    expect(presenter.latest('RUN_STATUS')!.status).toBe('not_started');
    void host;
  });

  test('slides edited on the Questions page reach the Run page and the screen; adding one follows the freeze', async () => {
    const { host, presenter, owner, event, show } = await open({ teams: 0 });
    const welcome = event.slideIds[1]!;

    await show({ type: 'slide', id: welcome });
    await presenter.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'slide' && m.activeItem.id === welcome);

    // Edited while on screen: every page gets it, and hosts get the slides again.
    host.mark();
    expect((await owner.patch(`/api/slides/${welcome}`, { content: 'Welcome back' })).status).toBe(200);
    await presenter.waitFor(
      'ACTIVE_ITEM',
      (m) => m.activeItem?.type === 'slide' && m.activeItem.content === 'Welcome back'
    );
    const changed = await host.waitFor('SLIDES_CHANGED');
    expect(changed.slides.map((s) => [s.number, s.beforeQuestion])).toEqual([
      [1, 1],
      [2, 1],
      [3, 1]
    ]);

    // Moved before question 3, then a pause slide added at the end.
    host.mark();
    expect((await owner.patch(`/api/slides/${welcome}`, { beforeQuestion: 3 })).status).toBe(200);
    const moved = await host.waitFor('SLIDES_CHANGED');
    expect(moved.slides.map((s) => [s.id, s.number, s.beforeQuestion])).toEqual([
      [event.slideIds[0]!, 1, 1],
      [event.slideIds[2]!, 2, 1],
      [welcome, 3, 3]
    ]);

    const added = await owner.post(`/api/events/${event.id}/slides`, {
      type: 'pause',
      content: 'Lunch',
      seconds: 1800
    });
    expect(added.status).toBe(200);

    // The run started: slides can't be added, moved or deleted, but their text can change.
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    expect((await owner.post(`/api/events/${event.id}/slides`, { type: 'slide', content: 'Late' })).status).toBe(423);
    expect((await owner.patch(`/api/slides/${welcome}`, { beforeQuestion: 1 })).status).toBe(423);
    expect((await owner.delete(`/api/slides/${added.data.slideId}`)).status).toBe(423);
    expect((await owner.patch(`/api/slides/${added.data.slideId}`, { seconds: 600 })).status).toBe(200);
    expect((await owner.patch(`/api/slides/${welcome}`, { content: '' })).status).toBe(400);
  });
});
