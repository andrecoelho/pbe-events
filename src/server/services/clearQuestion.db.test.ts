// Clearing one question's grades or answers (#96). Needs a local database (src/server/testing/localDatabase.ts).
import { clearQuestionAnswers, clearQuestionGrades } from '@/server/services/answers';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';

const events: string[] = [];

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

// Two locked questions; on each, team 1's answer is graded by a judge and team 2's has automatic points only.
async function makeEvent() {
  const eventId = `test-clear-${Bun.randomUUIDv7()}`;
  const id = (name: string) => `${eventId}-${name}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Clear question test')`;
  await sql`INSERT INTO runs (event_id, status, grace_period) VALUES (${eventId}, 'completed', 2)`;
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${id('en')}, 'en', 'English', ${eventId})`;

  for (const team of [1, 2]) {
    await sql`
      INSERT INTO teams (id, number, name, event_id, language_id)
      VALUES (${id(`t${team}`)}, ${team}, ${`T${team}`}, ${eventId}, ${id('en')})
    `;
  }

  for (const q of [1, 2]) {
    await sql`
      INSERT INTO questions (id, number, type, max_points, seconds, event_id, locked)
      VALUES (${id(`q${q}`)}, ${q}, 'FB', 1, 30, ${eventId}, true)
    `;
    await sql`
      INSERT INTO translations (id, prompt, answer, language_id, question_id)
      VALUES (${id(`tr${q}`)}, 'The __', 'key', ${id('en')}, ${id(`q${q}`)})
    `;
    await sql`
      INSERT INTO answers (id, answer, question_id, team_id, translation_id, auto_points_awarded, points_awarded,
        graded_at)
      VALUES
        (${id(`a${q}1`)}, 'x', ${id(`q${q}`)}, ${id('t1')}, ${id(`tr${q}`)}, 0, 1, CURRENT_TIMESTAMP),
        (${id(`a${q}2`)}, 'key', ${id(`q${q}`)}, ${id('t2')}, ${id(`tr${q}`)}, 1, NULL, NULL)
    `;
  }

  return { eventId, q1: id('q1'), q2: id('q2') };
}

const answers = (questionId: string) => sql`
  SELECT answer, auto_points_awarded AS auto, points_awarded AS points, graded_at IS NOT NULL AS graded
  FROM answers WHERE question_id = ${questionId} ORDER BY answer
`;

describe.skipIf(!hasLocalDatabase)('clearing one question', () => {
  test('clearing grades removes judges’ points and graders, keeping answers and automatic points', async () => {
    const { eventId, q1, q2 } = await makeEvent();

    expect(await clearQuestionGrades(eventId, q1)).toBe(1);
    expect(await answers(q1)).toEqual([
      { answer: 'key', auto: 1, points: null, graded: false },
      { answer: 'x', auto: 0, points: null, graded: false }
    ]);
    // Nothing left to clear; the other question keeps its grade.
    expect(await clearQuestionGrades(eventId, q1)).toBe(0);
    expect((await answers(q2))[1]).toEqual({ answer: 'x', auto: 0, points: 1, graded: true });
  });

  test('clearing answers deletes only that question’s answers and keeps its lock', async () => {
    const { eventId, q1, q2 } = await makeEvent();

    expect(await clearQuestionAnswers(eventId, q1)).toBe(2);
    expect(await answers(q1)).toEqual([]);
    expect(await answers(q2)).toHaveLength(2);

    const [question] = await sql`SELECT locked FROM questions WHERE id = ${q1}`;
    expect(question.locked).toBe(true);
  });

  test('a question from another event is refused and changes nothing', async () => {
    const first = await makeEvent();
    const other = await makeEvent();

    expect(await clearQuestionGrades(other.eventId, first.q1)).toBeNull();
    expect(await clearQuestionAnswers(other.eventId, first.q1)).toBeNull();
    expect(await answers(first.q1)).toHaveLength(2);
    expect((await answers(first.q1))[1]!.graded).toBe(true);
  });
});
