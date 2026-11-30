// replaceQuestions against a real database. Runs only when POSTGRES_URL is a local dev database
// (`mise run db`); CI has none, so it skips there. Each test builds its own throwaway event.
import { HttpError } from '@/server/http/route';
import type { LanguageDefinition, QuestionImport } from '@/server/questionsFile';
import { deleteLanguage } from '@/server/services/languages';
import {
  addTranslation,
  createQuestion,
  deleteTranslation,
  getQuestion,
  getQuestionsForExport,
  replaceQuestions,
  updateQuestion,
  updateTranslation
} from '@/server/services/questions';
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

const english = { code: 'en', name: 'English' };
const spanish = { code: 'es', name: 'Spanish' };

function questionsIn(languages: LanguageDefinition[]): QuestionImport[] {
  return [
    {
      type: 'P',
      maxPoints: 2,
      seconds: 30,
      translations: languages.map((language) => ({ lang: language.code, prompt: `Q (${language.code})`, answer: 'A' }))
    }
  ];
}

const events: string[] = [];

// An event with English and Spanish, one team on each, and one question.
async function makeEvent() {
  const eventId = `test-import-${Bun.randomUUIDv7()}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Import test')`;
  await replaceQuestions(eventId, [english, spanish], questionsIn([english, spanish]));

  const languages: { id: string; code: string }[] = await sql`
    SELECT id, code FROM languages WHERE event_id = ${eventId}
  `;
  const id = (code: string) => languages.find((language) => language.code === code)!.id;

  await sql`
    INSERT INTO teams (id, number, name, event_id, language_id) VALUES
      (${`${eventId}-t1`}, 1, 'Team En', ${eventId}, ${id('en')}),
      (${`${eventId}-t2`}, 2, 'Team Es', ${eventId}, ${id('es')})
  `;

  return { eventId, enId: id('en'), esId: id('es') };
}

async function teamLanguages(eventId: string) {
  const rows: { name: string; code: string; language_id: string }[] = await sql`
    SELECT t.name, l.code, t.language_id FROM teams t JOIN languages l ON l.id = t.language_id
    WHERE t.event_id = ${eventId} ORDER BY t.number
  `;
  return rows.map((row) => ({ ...row }));
}

async function addAnswer(eventId: string) {
  const [translation]: { id: string; question_id: string }[] = await sql`
    SELECT t.id, t.question_id FROM translations t JOIN questions q ON q.id = t.question_id
    WHERE q.event_id = ${eventId} LIMIT 1
  `;
  await sql`
    INSERT INTO answers (id, answer, question_id, team_id, translation_id)
    VALUES (${Bun.randomUUIDv7()}, 'A', ${translation!.question_id}, ${`${eventId}-t1`}, ${translation!.id})
  `;
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the import to be refused');
}

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

describe.skipIf(!isLocalDatabase())('replaceQuestions with teams', () => {
  test('re-importing the same languages keeps the teams on them and takes the new names', async () => {
    const { eventId, enId, esId } = await makeEvent();
    const espanol = { code: 'es', name: 'Español' };

    await replaceQuestions(eventId, [english, espanol], questionsIn([english, espanol]));

    expect(await teamLanguages(eventId)).toEqual([
      { name: 'Team En', code: 'en', language_id: enId },
      { name: 'Team Es', code: 'es', language_id: esId }
    ]);
    const [es]: { name: string }[] = await sql`SELECT name FROM languages WHERE id = ${esId}`;
    expect(es!.name).toBe('Español');
  });

  test('adds languages that are new in the file', async () => {
    const { eventId } = await makeEvent();
    const french = { code: 'fr', name: 'French' };

    await replaceQuestions(eventId, [english, spanish, french], questionsIn([english, spanish, french]));

    const codes: { code: string }[] = await sql`SELECT code FROM languages WHERE event_id = ${eventId} ORDER BY code`;
    expect(codes.map((row) => row.code)).toEqual(['en', 'es', 'fr']);
  });

  test('refuses to drop a language teams use, and changes nothing', async () => {
    const { eventId } = await makeEvent();
    const before = await teamLanguages(eventId);

    const error = await rejection(replaceQuestions(eventId, [english], questionsIn([english])));

    expect(error.status).toBe(409);
    expect(error.details).toMatchObject({
      missingLanguages: [
        { code: 'es', name: 'Spanish', teamCount: 1, teams: [{ id: `${eventId}-t2`, number: 2, name: 'Team Es' }] }
      ],
      answerCount: 0,
      fileLanguages: [english]
    });
    expect(await teamLanguages(eventId)).toEqual(before);
    const translations: { count: number }[] = await sql`
      SELECT COUNT(*)::int AS count FROM translations t JOIN questions q ON q.id = t.question_id WHERE q.event_id = ${eventId}
    `;
    expect(translations[0]!.count).toBe(2);
  });

  test('moves the teams to teamLanguage and deletes the dropped language', async () => {
    const { eventId, enId } = await makeEvent();

    await replaceQuestions(eventId, [english], questionsIn([english]), { teamLanguage: 'en' });

    expect(await teamLanguages(eventId)).toEqual([
      { name: 'Team En', code: 'en', language_id: enId },
      { name: 'Team Es', code: 'en', language_id: enId }
    ]);
    const codes: { code: string }[] = await sql`SELECT code FROM languages WHERE event_id = ${eventId}`;
    expect(codes.map((row) => row.code)).toEqual(['en']);
  });

  test('moves each team to its own language from teamLanguages', async () => {
    const { eventId, enId, esId } = await makeEvent();
    const french = { code: 'fr', name: 'French' };
    await replaceQuestions(eventId, [english, spanish, french], questionsIn([english, spanish, french]));
    const [fr]: { id: string }[] = await sql`SELECT id FROM languages WHERE event_id = ${eventId} AND code = 'fr'`;
    await sql`
      INSERT INTO teams (id, number, name, event_id, language_id) VALUES
        (${`${eventId}-t3`}, 3, 'Team Fr 1', ${eventId}, ${fr!.id}),
        (${`${eventId}-t4`}, 4, 'Team Fr 2', ${eventId}, ${fr!.id})
    `;

    await replaceQuestions(eventId, [english, spanish], questionsIn([english, spanish]), {
      teamLanguages: { [`${eventId}-t3`]: 'en', [`${eventId}-t4`]: 'es' }
    });

    expect((await teamLanguages(eventId)).map((team) => [team.name, team.language_id])).toEqual([
      ['Team En', enId],
      ['Team Es', esId],
      ['Team Fr 1', enId],
      ['Team Fr 2', esId]
    ]);
  });

  test('lists only the teams teamLanguages leaves out, and changes nothing', async () => {
    const { eventId } = await makeEvent();
    await sql`
      INSERT INTO teams (id, number, name, event_id, language_id)
      SELECT ${`${eventId}-t3`}, 3, 'Team Es 2', ${eventId}, language_id FROM teams WHERE id = ${`${eventId}-t2`}
    `;
    const before = await teamLanguages(eventId);

    const error = await rejection(
      replaceQuestions(eventId, [english], questionsIn([english]), { teamLanguages: { [`${eventId}-t2`]: 'en' } })
    );

    expect(error.status).toBe(409);
    expect(error.details).toMatchObject({
      missingLanguages: [{ code: 'es', teamCount: 1, teams: [{ id: `${eventId}-t3`, number: 3, name: 'Team Es 2' }] }]
    });
    expect(await teamLanguages(eventId)).toEqual(before);
  });

  test('teamLanguages wins over teamLanguage, which covers the rest', async () => {
    const { eventId, enId, esId } = await makeEvent();
    const french = { code: 'fr', name: 'French' };
    await replaceQuestions(eventId, [english, spanish, french], questionsIn([english, spanish, french]));
    await sql`UPDATE teams SET language_id = (SELECT id FROM languages WHERE event_id = ${eventId} AND code = 'fr') WHERE event_id = ${eventId}`;

    await replaceQuestions(eventId, [english, spanish], questionsIn([english, spanish]), {
      teamLanguage: 'en',
      teamLanguages: { [`${eventId}-t2`]: 'es' }
    });

    expect((await teamLanguages(eventId)).map((team) => team.language_id)).toEqual([enId, esId]);
  });

  test('drops a language no team uses without asking', async () => {
    const { eventId, esId } = await makeEvent();
    await sql`UPDATE teams SET language_id = (SELECT id FROM languages WHERE event_id = ${eventId} AND code = 'en') WHERE language_id = ${esId}`;

    await replaceQuestions(eventId, [english], questionsIn([english]));

    const codes: { code: string }[] = await sql`SELECT code FROM languages WHERE event_id = ${eventId}`;
    expect(codes.map((row) => row.code)).toEqual(['en']);
  });

  test('rejects a teamLanguage that is not in the file', async () => {
    const { eventId } = await makeEvent();

    const error = await rejection(replaceQuestions(eventId, [english], questionsIn([english]), { teamLanguage: 'de' }));

    expect(error.status).toBe(400);
  });

  test('rejects a teamLanguages entry that is not in the file', async () => {
    const { eventId } = await makeEvent();

    const error = await rejection(
      replaceQuestions(eventId, [english], questionsIn([english]), { teamLanguages: { [`${eventId}-t2`]: 'de' } })
    );

    expect(error.status).toBe(400);
  });

  test('refuses to erase recorded answers unless deleteAnswers is set', async () => {
    const { eventId } = await makeEvent();
    await addAnswer(eventId);

    const error = await rejection(replaceQuestions(eventId, [english, spanish], questionsIn([english, spanish])));
    expect(error.status).toBe(409);
    expect(error.details).toMatchObject({ missingLanguages: [], answerCount: 1 });

    await replaceQuestions(eventId, [english, spanish], questionsIn([english, spanish]), { deleteAnswers: true });
    const answers: { count: number }[] = await sql`
      SELECT COUNT(*)::int AS count FROM answers a JOIN teams t ON t.id = a.team_id WHERE t.event_id = ${eventId}
    `;
    expect(answers[0]!.count).toBe(0);
  });

  test('reports both conflicts at once', async () => {
    const { eventId } = await makeEvent();
    await addAnswer(eventId);

    const error = await rejection(replaceQuestions(eventId, [english], questionsIn([english])));

    expect(error.details).toMatchObject({ missingLanguages: [{ code: 'es', teamCount: 1 }], answerCount: 1 });
  });
});

describe.skipIf(!isLocalDatabase())('True/False answers (#9)', () => {
  async function emptyEvent() {
    const eventId = `test-tf-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'TF test')`;
    return eventId;
  }

  test('a new TF question starts as False, and the answer can be changed', async () => {
    const eventId = await emptyEvent();
    const created = await createQuestion(eventId, { type: 'TF', maxPoints: 1, seconds: 20 });

    expect(created.trueFalseAnswer).toBe(false);

    await updateQuestion((await getQuestion(created.id))!, { trueFalseAnswer: true });
    expect((await getQuestion(created.id))!.true_false_answer).toBe(true);
  });

  test('a question that becomes TF gets False, and only TF questions take an answer', async () => {
    const eventId = await emptyEvent();
    const created = await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 20 });

    expect(created.trueFalseAnswer).toBeNull();
    expect((await rejection(updateQuestion((await getQuestion(created.id))!, { trueFalseAnswer: true }))).status).toBe(
      400
    );

    await updateQuestion((await getQuestion(created.id))!, { type: 'TF' });
    expect((await getQuestion(created.id))!.true_false_answer).toBe(false);
  });

  test('the database refuses a TF question without an answer', async () => {
    const eventId = await emptyEvent();

    await expect(
      sql`INSERT INTO questions (id, number, type, max_points, seconds, event_id)
        VALUES (${Bun.randomUUIDv7()}, 1, 'TF', 1, 20, ${eventId})`
    ).rejects.toThrow('questions_true_false_answer_check');
  });

  test('import stores the answer once and export writes it on the question', async () => {
    const eventId = await emptyEvent();

    await replaceQuestions(
      eventId,
      [english, spanish],
      [
        {
          type: 'TF',
          answer: true,
          maxPoints: 1,
          seconds: 20,
          translations: [
            { lang: 'en', prompt: 'True?', clarification: 'Because' },
            { lang: 'es', prompt: '¿Verdad?' }
          ]
        }
      ]
    );

    const stored: { true_false_answer: boolean; answers: string[] }[] = await sql`
      SELECT q.true_false_answer, array_agg(t.answer) AS answers
      FROM questions q JOIN translations t ON t.question_id = q.id
      WHERE q.event_id = ${eventId} GROUP BY q.id
    `;
    expect(stored[0]!.true_false_answer).toBe(true);
    expect(stored[0]!.answers).toEqual(['', '']);

    const exported = await getQuestionsForExport(eventId);
    expect(exported.questions[0]).toEqual({
      type: 'TF',
      answer: true,
      maxPoints: 1,
      seconds: 20,
      translations: [
        { lang: 'en', prompt: 'True?', clarification: 'Because' },
        { lang: 'es', prompt: '¿Verdad?' }
      ]
    });
  });
});

describe.skipIf(!isLocalDatabase())('Fill in the blank points (#63)', () => {
  test('follow the blanks as translations are added, edited and deleted', async () => {
    const eventId = `test-fb-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'FB test')`;
    await replaceQuestions(eventId, [english, spanish], []);
    const languages: { id: string; code: string }[] =
      await sql`SELECT id, code FROM languages WHERE event_id = ${eventId}`;
    const languageId = (code: string) => languages.find((l) => l.code === code)!.id;
    const points = async (id: string) => (await getQuestion(id))!.max_points;

    const created = await createQuestion(eventId, { type: 'FB', maxPoints: 5, seconds: 20 });
    expect(created.maxPoints).toBe(1);

    const enId = await addTranslation({
      questionId: created.id,
      languageId: languageId('en'),
      prompt: '__, __ and __',
      answer: 'a | b | c'
    });
    expect(await points(created.id)).toBe(3);

    const [en]: {
      id: string;
      prompt: string;
      answer: string;
      clarification: string | null;
      language_id: string;
      question_id: string;
    }[] =
      await sql`SELECT id, prompt, answer, clarification, language_id, question_id FROM translations WHERE id = ${enId}`;
    await updateTranslation({ ...en!, prompt: '__ and __', answer: 'a | b' });
    expect(await points(created.id)).toBe(2);

    const esId = await addTranslation({
      questionId: created.id,
      languageId: languageId('es'),
      prompt: '__, __, __, __',
      answer: ''
    });
    expect(await points(created.id)).toBe(4);

    await deleteTranslation({ id: esId, question_id: created.id });
    expect(await points(created.id)).toBe(2);

    expect((await rejection(updateQuestion((await getQuestion(created.id))!, { maxPoints: 9 }))).status).toBe(400);
  });

  test('a question that becomes FB takes its blanks, and deleting a language recounts', async () => {
    const eventId = `test-fb-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'FB test')`;
    await replaceQuestions(
      eventId,
      [english, spanish],
      [
        {
          type: 'P',
          maxPoints: 7,
          seconds: 20,
          translations: [
            { lang: 'en', prompt: '__ and __', answer: 'a | b' },
            { lang: 'es', prompt: '__, __ y __', answer: 'a | b | c' }
          ]
        }
      ]
    );
    const [question]: { id: string }[] = await sql`SELECT id FROM questions WHERE event_id = ${eventId}`;

    await updateQuestion((await getQuestion(question!.id))!, { type: 'FB' });
    expect((await getQuestion(question!.id))!.max_points).toBe(3);

    const [es]: { id: string }[] = await sql`SELECT id FROM languages WHERE event_id = ${eventId} AND code = 'es'`;
    await deleteLanguage(eventId, es!.id);
    expect((await getQuestion(question!.id))!.max_points).toBe(2);
  });
});

describe.skipIf(!isLocalDatabase())('getQuestionsForExport', () => {
  test('lists languages and translations in language code order, whatever order they were added in', async () => {
    const eventId = `test-export-${Bun.randomUUIDv7()}`;
    events.push(eventId);

    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Export test')`;
    await replaceQuestions(eventId, [spanish, english], questionsIn([spanish, english]));

    const exported = await getQuestionsForExport(eventId);

    expect(exported.languages.map((language) => language.code)).toEqual(['en', 'es']);
    expect(exported.questions[0]!.translations.map((translation) => translation.lang)).toEqual(['en', 'es']);
  });
});
