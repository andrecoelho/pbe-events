// The writes a live run makes (grading, locking, challenges) only touch the event they're given (#43). Needs a local
// database (src/server/testing/localDatabase.ts).
import {
  getQuestionAnswers,
  markAnswersGraded,
  saveAnswer,
  setAnswerChallenged,
  setAnswerPoints
} from '@/server/services/answers';
import { getRun, saveActiveItem } from '@/server/services/runs';
import type { ActiveItem } from '@/types';
import { setQuestionLocked } from '@/server/services/questions';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

const events: string[] = [];

// An event with one question, one team and that team's answer, and a judge.
async function makeEvent() {
  const eventId = `test-live-${Bun.randomUUIDv7()}`;
  const id = (name: string) => `${eventId}-${name}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Live writes test')`;
  await sql`
    INSERT INTO users (id, email, password, first_name, last_name)
    VALUES (${id('judge')}, ${`${id('judge')}@example.com`}, 'x', 'Maria', 'Silva')
  `;
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${id('en')}, 'en', 'English', ${eventId})`;
  await sql`INSERT INTO teams (id, number, name, event_id, language_id) VALUES (${id('t')}, 1, 'T', ${eventId}, ${id('en')})`;
  await sql`
    INSERT INTO questions (id, number, type, max_points, seconds, event_id)
    VALUES (${id('q')}, 1, 'P', 4, 30, ${eventId})
  `;
  await sql`
    INSERT INTO translations (id, prompt, answer, language_id, question_id)
    VALUES (${id('tr')}, 'P', 'A', ${id('en')}, ${id('q')})
  `;
  await sql`
    INSERT INTO answers (id, answer, question_id, team_id, translation_id)
    VALUES (${id('a')}, 'x', ${id('q')}, ${id('t')}, ${id('tr')})
  `;

  return {
    eventId,
    questionId: id('q'),
    answerId: id('a'),
    teamId: id('t'),
    translationId: id('tr'),
    judge: id('judge')
  };
}

async function state(questionId: string) {
  const [row] = await sql`
    SELECT q.locked, a.points_awarded, a.challenged, a.graded_by
    FROM questions q JOIN answers a ON a.question_id = q.id WHERE q.id = ${questionId}
  `;
  return { ...row };
}

const untouched = { locked: false, points_awarded: null, challenged: false, graded_by: null };

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
    await sql`DELETE FROM users WHERE id = ${`${eventId}-judge`}`;
  }
});

describe.skipIf(!hasLocalDatabase)('live run writes', () => {
  test('change the question and answer on their own event', async () => {
    const a = await makeEvent();

    expect(await setQuestionLocked(a.eventId, a.questionId, true)).toBe(true);
    expect(await setAnswerPoints(a.eventId, a.answerId, 3, a.judge)).toEqual({
      questionId: a.questionId,
      teamId: a.teamId,
      grader: { userId: a.judge, name: 'Maria Silva', at: expect.any(Number) }
    });
    await setAnswerChallenged(a.eventId, a.answerId, true);

    expect(await state(a.questionId)).toEqual({
      locked: true,
      points_awarded: 3,
      challenged: true,
      graded_by: a.judge
    });
  });

  test("leave another event's question and answer alone", async () => {
    const a = await makeEvent();
    const b = await makeEvent();

    expect(await setQuestionLocked(a.eventId, b.questionId, true)).toBe(false);
    expect(await markAnswersGraded(a.eventId, b.questionId, [b.answerId], a.judge)).toBeNull();
    expect(await setAnswerPoints(a.eventId, b.answerId, 3, a.judge)).toBeNull();
    await setAnswerChallenged(a.eventId, b.answerId, true);

    expect(await state(b.questionId)).toEqual(untouched);
  });
});

describe.skipIf(!hasLocalDatabase)('answers in the active item (#54)', () => {
  test('come from the answers table, one entry per team', async () => {
    const a = await makeEvent();
    await setAnswerPoints(a.eventId, a.answerId, 2, a.judge);

    expect(await getQuestionAnswers(a.eventId, a.questionId)).toEqual({
      [a.teamId]: {
        answerId: a.answerId,
        answerText: 'x',
        languageCode: 'en',
        teamId: a.teamId,
        teamNumber: 1,
        points: 2,
        autoPoints: null,
        challenged: false,
        grader: { userId: a.judge, name: 'Maria Silva', at: expect.any(Number) }
      }
    });
  });

  test('are not stored with the run, and are read back from the table', async () => {
    const a = await makeEvent();
    await sql`INSERT INTO runs (event_id) VALUES (${a.eventId})`;

    const item: ActiveItem = {
      type: 'question',
      id: a.questionId,
      number: 1,
      phase: 'answer',
      locked: true,
      translations: [{ languageCode: 'en', answer: 'A' }],
      answers: {
        stale: {
          answerId: 'stale',
          answerText: 'old copy',
          languageCode: 'en',
          teamId: 'stale',
          teamNumber: 9,
          points: 4,
          autoPoints: null,
          challenged: false,
          grader: null
        }
      }
    };

    await saveActiveItem(a.eventId, item);

    const [stored] = await sql`SELECT active_item FROM runs WHERE event_id = ${a.eventId}`;
    expect('answers' in stored.active_item).toBe(false);

    const run = await getRun(a.eventId);
    const answers =
      run?.active_item?.type === 'question' && run.active_item.phase === 'answer' ? run.active_item.answers : null;
    expect(Object.keys(answers ?? {})).toEqual([a.teamId]);
    expect(answers?.[a.teamId]?.answerText).toBe('x');
  });
});

describe.skipIf(!hasLocalDatabase)('who graded each answer (#106)', () => {
  const graded = async (answerId: string) => {
    const [row] = await sql`SELECT graded_by, graded_at FROM answers WHERE id = ${answerId}`;
    return row as { graded_by: string | null; graded_at: Date | null };
  };

  test('giving points records the grader and the time; clearing them leaves the answer ungraded', async () => {
    const a = await makeEvent();
    const before = Date.now();

    await setAnswerPoints(a.eventId, a.answerId, 3, a.judge);
    const row = await graded(a.answerId);
    expect(row.graded_by).toBe(a.judge);
    expect(row.graded_at!.getTime()).toBeGreaterThanOrEqual(before - 1000);

    expect((await setAnswerPoints(a.eventId, a.answerId, null, a.judge))?.grader).toBeNull();
    expect(await graded(a.answerId)).toEqual({ graded_by: null, graded_at: null });
  });

  test('Mark graded records the judge on the answers they were shown that have no grader yet', async () => {
    const a = await makeEvent();
    const other = `${a.eventId}-other`;
    await sql`
      INSERT INTO users (id, email, password, first_name, last_name)
      VALUES (${other}, ${`${other}@example.com`}, 'x', 'Joe', 'Doe')
    `;
    await sql`INSERT INTO teams (id, number, name, event_id, language_id) VALUES (${`${a.eventId}-t2`}, 2, 'T2', ${a.eventId}, ${`${a.eventId}-en`})`;
    await sql`INSERT INTO teams (id, number, name, event_id, language_id) VALUES (${`${a.eventId}-t3`}, 3, 'T3', ${a.eventId}, ${`${a.eventId}-en`})`;
    const second = await saveAnswer({
      questionId: a.questionId,
      teamId: `${a.eventId}-t2`,
      translationId: a.translationId,
      text: 'y',
      autoPoints: 2
    });
    const unseen = await saveAnswer({
      questionId: a.questionId,
      teamId: `${a.eventId}-t3`,
      translationId: a.translationId,
      text: 'z',
      autoPoints: null
    });

    try {
      await setAnswerPoints(a.eventId, a.answerId, 4, other);

      const result = await markAnswersGraded(a.eventId, a.questionId, [a.answerId, second], a.judge);

      // The first answer keeps its grader; the automatic one is accepted as it is; the one not shown stays ungraded.
      expect(result).toEqual({
        answerIds: [second],
        grader: { userId: a.judge, name: 'Maria Silva', at: expect.any(Number) }
      });
      expect((await graded(a.answerId)).graded_by).toBe(other);
      expect((await graded(second)).graded_by).toBe(a.judge);
      expect(await graded(unseen)).toEqual({ graded_by: null, graded_at: null });

      const [row] = await sql`SELECT points_awarded, auto_points_awarded FROM answers WHERE id = ${second}`;
      expect({ ...row }).toEqual({ points_awarded: null, auto_points_awarded: 2 });

      // Marking it again changes nothing.
      expect((await markAnswersGraded(a.eventId, a.questionId, [second], other))?.answerIds).toEqual([]);
    } finally {
      await sql`DELETE FROM events WHERE id = ${a.eventId}`;
      await sql`DELETE FROM users WHERE id = ${other}`;
    }
  });

  test('a new answer from the team clears its grader', async () => {
    const a = await makeEvent();
    await markAnswersGraded(a.eventId, a.questionId, [a.answerId], a.judge);

    await saveAnswer({
      questionId: a.questionId,
      teamId: a.teamId,
      translationId: a.translationId,
      text: 'new',
      autoPoints: null
    });

    expect(await graded(a.answerId)).toEqual({ graded_by: null, graded_at: null });
  });

  test("a deleted grader's answers stay graded, by an unknown person", async () => {
    const a = await makeEvent();
    await setAnswerPoints(a.eventId, a.answerId, 1, a.judge);
    await sql`DELETE FROM users WHERE id = ${a.judge}`;

    expect((await getQuestionAnswers(a.eventId, a.questionId))[a.teamId]?.grader).toEqual({
      userId: null,
      name: null,
      at: expect.any(Number)
    });
  });
});
