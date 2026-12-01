// Grading in a live run (#78): automatic grades for True/False and Fill in the blank (#64), a judge's points
// winning over them, results adding up (#27), challenges, and a corrected answer key regrading (#95). See
// liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { LiveClient } from '@/server/testing/liveClient';
import { isItem, openLiveRun, type LiveRun } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import type { RunQuestion } from '@/types';

describe.skipIf(!hasLocalDatabase)('live run: grading', () => {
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

  // Every team answers question `n` (1-based), in team order.
  async function answerAll(n: number, answers: (string | boolean)[]) {
    await run!.openQuestion(n);

    for (const [i, answer] of answers.entries()) {
      await run!.teams[i]!.ok({ type: 'SUBMIT_ANSWER', answer });
    }
  }

  // The question's answers as the Grade page loads them, by team number: [answer, auto points, judge's points], for
  // the teams that answered.
  async function grades(n: number) {
    const { data } = await run!.judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${run!.event.id}/answers`);
    const question = data.questions.find((q) => q.number === n)!;

    return Object.values(question.answers)
      .filter((a) => a.answerId !== null)
      .sort((a, b) => a.teamNumber - b.teamNumber)
      .map((a) => [a.answerText, a.autoPoints, a.points]);
  }

  async function totals() {
    const { data } = await run!.owner.get(`/api/events/${run!.event.id}/results`);

    return data.teams.map((t: { number: number; totalPoints: number }) => [t.number, Number(t.totalPoints)]);
  }

  test('True/False and Fill in the blank answers are graded as they’re saved', async () => {
    run = await openLiveRun(server.url);

    // True/False: one key for every language; a boolean is saved as 'true'/'false'.
    await answerAll(3, [true, 'false', 'true']);
    expect(await grades(3)).toEqual([
      ['true', 1, null],
      ['false', 0, null],
      ['true', 1, null]
    ]);

    // Fill in the blank: one point per blank; case, accents and punctuation don't count. Team 3 answers in Spanish.
    await answerAll(4, ['shadrach | MESHACH | Abednego', 'Shadrach | Misael | Abednego', 'Sadrac | Mesac | Abednego']);
    expect(await grades(4)).toEqual([
      ['shadrach | MESHACH | Abednego', 3, null],
      ['Shadrach | Misael | Abednego', 2, null],
      ['Sadrac | Mesac | Abednego', 3, null]
    ]);

    // Points questions wait for a judge.
    await answerAll(1, ['Ten days', 'Seven', 'Diez días']);
    expect((await grades(1)).map(([, auto]) => auto)).toEqual([null, null, null]);

    expect(await totals()).toEqual([
      [1, 4],
      [2, 2],
      [3, 4]
    ]);
  });

  test('a judge’s points win over the automatic grade, reach every screen, and add up in the results', async () => {
    run = await openLiveRun(server.url);
    const { host, presenter, judge, event, baseUrl, owner } = run;
    const results = await LiveClient.connect(baseUrl, 'results', { eventId: event.id, cookie: owner.cookie });

    try {
      await answerAll(4, ['Shadrach | Meshach | Abednego', 'Shadrach | Misael | Abednego', 'x']);
      await results.waitFor('RESULTS_CHANGED');
      await answerAll(1, ['Ten days', 'Seven', 'Diez días']);

      const q1 = event.questionIds[0]!;
      const q4 = event.questionIds[3]!;
      const { data } = await run.judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${event.id}/answers`);
      const answerId = (n: number, team: number) =>
        data.questions.find((q) => q.number === n)!.answers[event.teams[team - 1]!.id]!.answerId!;

      // Points: the judge grades every team.
      for (const [team, points] of [
        [1, 1],
        [2, 0],
        [3, 1]
      ] as const) {
        await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(1, team), points });
      }

      // Fill in the blank: the judge accepts team 2's spelling, overriding its 2 automatic points.
      results.mark();
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(4, 2), points: 3 });
      await results.waitFor('RESULTS_CHANGED');

      for (const c of [host, presenter, judge]) {
        await c.waitFor(
          'POINTS_UPDATED',
          (m) => m.questionId === q4 && m.answerId === answerId(4, 2) && m.points === 3
        );
      }

      expect(await grades(4)).toEqual([
        ['Shadrach | Meshach | Abednego', 3, null],
        ['Shadrach | Misael | Abednego', 2, 3],
        ['x', 0, null]
      ]);
      expect(await totals()).toEqual([
        [1, 4],
        [2, 3],
        [3, 1]
      ]);

      // Cleared, the automatic grade counts again.
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(4, 2), points: null });
      expect(await totals()).toEqual([
        [1, 4],
        [2, 2],
        [3, 1]
      ]);

      // Points on the question on screen show there too.
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(1, 3), points: 0 });
      await host.waitFor(
        'ACTIVE_ITEM',
        isItem(q1, 'prompt', (i) => 'answers' in i && i.answers[event.teams[2]!.id]?.points === 0)
      );

      // Marking a question graded tells every manager.
      await judge.ok({ type: 'SET_QUESTION_GRADED', questionId: q1, graded: true });
      for (const c of [host, presenter, judge]) {
        await c.waitFor('QUESTION_GRADED', (m) => m.questionId === q1 && m.graded);
      }
    } finally {
      results.close();
    }
  });

  test('a team challenges while the answer is shown', async () => {
    run = await openLiveRun(server.url, { teams: 2 });
    const { host, teams, event, show } = run;
    const q1 = event.questionIds[0]!;

    await answerAll(1, ['Ten days']);
    expect((await teams[0]!.send({ type: 'SUBMIT_CHALLENGE', questionId: q1, challenged: true })).ok).toBe(false);

    await show({ type: 'question', id: q1, phase: 'answer' });
    await teams[0]!.ok({ type: 'SUBMIT_CHALLENGE', questionId: q1, challenged: true });
    await host.waitFor(
      'ACTIVE_ITEM',
      isItem(q1, 'answer', (i) => 'answers' in i && i.answers[event.teams[0]!.id]?.challenged === true)
    );

    // Team 2 didn't answer, so it can't challenge.
    expect(await teams[1]!.send({ type: 'SUBMIT_CHALLENGE', questionId: q1, challenged: true })).toMatchObject({
      ok: false,
      error: 'Your team didn’t answer this question, so there’s nothing to challenge.'
    });
  });

  test('correcting an answered question’s key regrades it, until it is graded', async () => {
    run = await openLiveRun(server.url, { teams: 2 });
    const { judge, host, owner, event } = run;
    const q5 = event.questionIds[4]!;
    const q3 = event.questionIds[2]!;

    // The key says Nebuchadnezzar; team 1 spells it the way the organizers meant to accept.
    await answerAll(5, ['Nebuchadrezzar', 'Nebuchadnezzar']);
    expect((await grades(5)).map(([, auto]) => auto)).toEqual([0, 1]);

    host.mark();
    const corrected = await owner.patch(`/api/questions/translations/${q5}-en`, { answer: 'Nebuchadrezzar' });
    expect(corrected.status).toBe(200);
    await host.waitFor('QUESTION_CHANGED', (m) => m.questionId === q5);
    expect((await grades(5)).map(([, auto]) => auto)).toEqual([1, 0]);

    // True/False: flipping the key regrades both teams.
    await answerAll(3, [true, false]);
    expect((await owner.patch(`/api/questions/${q3}`, { trueFalseAnswer: false })).status).toBe(200);
    expect((await grades(3)).map(([, auto]) => auto)).toEqual([0, 1]);

    // Graded: the key can't change any more.
    await judge.ok({ type: 'SET_QUESTION_GRADED', questionId: q5, graded: true });
    const refused = await owner.patch(`/api/questions/translations/${q5}-en`, { answer: 'Nebuchadnezzar' });
    expect(refused.status).toBe(423);
    expect(refused.data.error).toContain('has been graded');
    expect((await grades(5)).map(([, auto]) => auto)).toEqual([1, 0]);
  });
});
