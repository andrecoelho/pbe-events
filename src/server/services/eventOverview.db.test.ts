// The event home page's counts (#69) against a real database. Runs only when POSTGRES_URL is a local dev
// database (`mise run db`); CI has none, so it skips there.
import { getEventCounts, getEventCountsFor } from '@/server/services/eventOverview';
import { addTeam, claimTeamDevice, newDeviceToken } from '@/server/services/teams';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';

function isLocalDatabase() {
  try {
    const url = new URL(process.env.POSTGRES_URL ?? '');
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !['15432', '15433'].includes(url.port);
  } catch {
    return false;
  }
}

const events: string[] = [];

async function makeEvent() {
  const eventId = `test-overview-${Bun.randomUUIDv7()}`;
  events.push(eventId);
  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Overview test')`;

  return eventId;
}

async function addLanguage(eventId: string, code: string) {
  const id = `${eventId}-${code}`;
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${id}, ${code}, ${code}, ${eventId})`;

  return id;
}

async function addQuestion(eventId: string, number: number, languageIds: string[]) {
  const id = `${eventId}-q${number}`;
  await sql`
    INSERT INTO questions (id, number, type, max_points, seconds, event_id)
    VALUES (${id}, ${number}, 'P', 1, 30, ${eventId})
  `;

  for (const languageId of languageIds) {
    await sql`
      INSERT INTO translations (id, prompt, answer, language_id, question_id)
      VALUES (${`${id}-${languageId}`}, 'Prompt', 'Answer', ${languageId}, ${id})
    `;
  }
}

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

describe.skipIf(!isLocalDatabase())('getEventCounts', () => {
  test('an empty event has nothing and has not started', async () => {
    const eventId = await makeEvent();

    expect(await getEventCounts(eventId)).toEqual({
      counts: {
        languages: 0,
        questions: 0,
        questionsMissingTranslations: 0,
        questionsWithBlankProblems: 0,
        teams: 0,
        teamsJoined: 0,
        slides: 0,
        judges: 0
      },
      runStatus: 'not_started',
      progress: { questions: 0, currentQuestion: null, questionsGraded: 0 }
    });
  });

  test('counts questions missing a translation in any language, and teams that joined', async () => {
    const eventId = await makeEvent();
    const en = await addLanguage(eventId, 'en');
    const es = await addLanguage(eventId, 'es');

    await addQuestion(eventId, 1, [en, es]);
    await addQuestion(eventId, 2, [en]);
    await addQuestion(eventId, 3, []);

    const eagles = await addTeam(eventId, 'Eagles', en);
    await addTeam(eventId, 'Lions', es);
    await claimTeamDevice(eagles.id, newDeviceToken());

    const { counts } = await getEventCounts(eventId);

    expect(counts.languages).toBe(2);
    expect(counts.questions).toBe(3);
    expect(counts.questionsMissingTranslations).toBe(2);
    expect(counts.teams).toBe(2);
    expect(counts.teamsJoined).toBe(1);
  });

  test('counts fill in the blank questions whose blanks and answer parts do not line up (#14)', async () => {
    const eventId = await makeEvent();
    const en = await addLanguage(eventId, 'en');
    const es = await addLanguage(eventId, 'es');
    const fb = async (number: number, translations: Record<string, [string, string]>) => {
      const id = `${eventId}-fb${number}`;
      await sql`
        INSERT INTO questions (id, number, type, max_points, seconds, event_id)
        VALUES (${id}, ${number}, 'FB', 1, 30, ${eventId})
      `;

      for (const [languageId, [prompt, answer]] of Object.entries(translations)) {
        await sql`
          INSERT INTO translations (id, prompt, answer, language_id, question_id)
          VALUES (${`${id}-${languageId}`}, ${prompt}, ${answer}, ${languageId}, ${id})
        `;
      }
    };

    await fb(1, { [en]: ['__ and __', 'a | b'], [es]: ['__ y __', 'a|b'] }); // fine
    await fb(2, { [en]: ['__, __ and __', 'Own, one, well-being'], [es]: ['__, __ y __', 'a | b | c'] }); // parts
    await fb(3, { [en]: ['__ and __', 'a | b'], [es]: ['__', 'a'] }); // languages differ
    await fb(4, { [en]: ['No blanks', 'a'] }); // no blanks
    await fb(5, { [en]: ['__', 'a'], [es]: ['', ''] }); // Spanish not written yet: not a blank problem
    await addQuestion(eventId, 6, [en, es]); // Points questions are never counted

    const { counts } = await getEventCounts(eventId);

    expect(counts.questionsWithBlankProblems).toBe(3);
  });

  test('reports the question on screen and how many questions are graded', async () => {
    const eventId = await makeEvent();
    const en = await addLanguage(eventId, 'en');

    await addQuestion(eventId, 1, [en]);
    await addQuestion(eventId, 2, [en]);
    await addQuestion(eventId, 3, [en]);
    await sql`UPDATE questions SET graded = true WHERE id = ${`${eventId}-q1`}`;
    await sql`
      INSERT INTO runs (event_id, status, active_item)
      VALUES (${eventId}, 'in_progress', ${{ type: 'question', number: 2 }}::jsonb)
    `;

    expect((await getEventCounts(eventId)).progress).toEqual({ questions: 3, currentQuestion: 2, questionsGraded: 1 });

    await sql`UPDATE runs SET active_item = ${{ type: 'blank' }}::jsonb WHERE event_id = ${eventId}`;

    expect((await getEventCounts(eventId)).progress.currentQuestion).toBeNull();
  });

  test('counts several events at once and leaves out unknown ids', async () => {
    const a = await makeEvent();
    const b = await makeEvent();
    await addLanguage(b, 'en');

    const all = await getEventCountsFor([a, b, 'no-such-event']);

    expect([...all.keys()].sort()).toEqual([a, b].sort());
    expect(all.get(a)?.counts.languages).toBe(0);
    expect(all.get(b)?.counts.languages).toBe(1);
  });
});
