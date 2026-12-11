// Event file import and export against a real database. Needs a local database (src/server/testing/localDatabase.ts).
// Each test builds its own throwaway event and users.
import { encodeEventFile, parseEventFile, type EventFile } from '@/server/eventFile';
import { HttpError } from '@/server/http/route';
import { getEventFileData, importEventFile, importNewEvent, type ImportOptions } from '@/server/services/eventFile';
import { addTranslation, createQuestion } from '@/server/services/questions';
import { listSlides } from '@/server/services/slides';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { LANGUAGE_COLORS, nextLanguageColor } from '@/languageColors';

const colors = async (eventId: string) =>
  Object.fromEntries(
    (await sql`SELECT code, color FROM languages WHERE event_id = ${eventId}`).map(
      (row: { code: string; color: string }) => [row.code, row.color]
    )
  );

const events: string[] = [];
const users: string[] = [];

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }

  for (const userId of users.splice(0)) {
    await sql`DELETE FROM users WHERE id = ${userId}`;
  }
});

const english = { code: 'en', name: 'English' };
const spanish = { code: 'es', name: 'Spanish' };

// A slide row of the file (#25), before the file's question `beforeQuestion` (past the last: the end).
const fileSlide = (content: string, beforeQuestion: number, type: 'slide' | 'pause' = 'slide', seconds = 0) => ({
  type,
  content,
  seconds,
  beforeQuestion,
  row: 1
});

const question = (prompt: string, codes: string[], row = 1) => ({
  type: 'P' as const,
  maxPoints: 2,
  seconds: 30,
  row,
  translations: codes.map((lang) => ({ lang, prompt: `${prompt} (${lang})`, answer: 'A' }))
});

async function makeUser(label: string) {
  const id = Bun.randomUUIDv7();
  const email = `test-${label}-${id}@example.com`;
  users.push(id);
  await sql`
    INSERT INTO users (id, email, password, first_name, last_name) VALUES (${id}, ${email}, 'x', ${label}, 'Test')
  `;
  return { id, email };
}

// An event owned by a new user, with English and Spanish, a team on each, one question and a slide before it.
async function makeEvent() {
  const eventId = `test-event-file-${Bun.randomUUIDv7()}`;
  events.push(eventId);
  const owner = await makeUser('owner');

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Event file test')`;
  await sql`INSERT INTO runs (event_id, status) VALUES (${eventId}, 'not_started')`;
  await sql`INSERT INTO permissions (user_id, event_id, role_id) VALUES (${owner.id}, ${eventId}, 'owner')`;
  await importEventFile(
    eventId,
    owner.id,
    {
      languages: [english, spanish],
      teams: [
        { name: 'Team En', language: 'en', row: 1 },
        { name: 'Team Es', language: 'es', row: 2 }
      ],
      questions: [question('First', ['en', 'es'])],
      slides: [fileSlide('Welcome', 1)]
    },
    { sections: ['languages', 'teams', 'questions'] }
  );

  const ids: { id: string; code: string }[] = await sql`SELECT id, code FROM languages WHERE event_id = ${eventId}`;
  const teams: { id: string; name: string }[] = await sql`SELECT id, name FROM teams WHERE event_id = ${eventId}`;

  return {
    eventId,
    owner,
    languageId: (code: string) => ids.find((l) => l.code === code)!.id,
    teamId: (name: string) => teams.find((t) => t.name === name)!.id
  };
}

const run = (eventId: string, userId: string, file: EventFile, options: ImportOptions) =>
  importEventFile(eventId, userId, file, options);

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

async function teamLanguages(eventId: string) {
  const rows: { name: string; code: string }[] = await sql`
    SELECT t.name, l.code FROM teams t JOIN languages l ON l.id = t.language_id WHERE t.event_id = ${eventId} ORDER BY t.number
  `;
  return rows.map((row) => [row.name, row.code]);
}

async function addAnswer(eventId: string, teamId: string) {
  const [translation]: { id: string; question_id: string }[] = await sql`
    SELECT t.id, t.question_id FROM translations t JOIN questions q ON q.id = t.question_id
    WHERE q.event_id = ${eventId} LIMIT 1
  `;
  await sql`
    INSERT INTO answers (id, answer, question_id, team_id, translation_id)
    VALUES (${Bun.randomUUIDv7()}, 'A', ${translation!.question_id}, ${teamId}, ${translation!.id})
  `;
}

describe.skipIf(!hasLocalDatabase)('importEventFile: adding (the default)', () => {
  test('keeps existing languages and adds new ones by code', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      {
        languages: [
          { code: 'EN', name: 'Inglés' },
          { code: 'fr', name: 'French' }
        ]
      },
      { sections: ['languages'] }
    );

    expect(summary.languages).toEqual({ added: [{ code: 'fr', name: 'French' }], kept: [english], removed: [] });
    const rows: { code: string; name: string }[] =
      await sql`SELECT code, name FROM languages WHERE event_id = ${eventId} ORDER BY code`;
    expect(rows.map((r) => [r.code, r.name])).toEqual([
      ['en', 'English'],
      ['es', 'Spanish'],
      ['fr', 'French']
    ]);
  });

  test('takes the file’s colors, picks the most different for the rest, and keeps existing languages’ (#8)', async () => {
    const { eventId, owner } = await makeEvent();

    await run(
      eventId,
      owner.id,
      {
        languages: [
          { code: 'en', name: 'English', color: '#000000' },
          { code: 'fr', name: 'French' },
          { code: 'de', name: 'German', color: LANGUAGE_COLORS[2] }
        ]
      },
      { sections: ['languages'] }
    );

    // The new French takes the color most different from English's blue, Spanish's orange and German's green.
    expect(await colors(eventId)).toEqual({
      en: LANGUAGE_COLORS[0],
      es: LANGUAGE_COLORS[1],
      de: LANGUAGE_COLORS[2],
      fr: nextLanguageColor(LANGUAGE_COLORS.slice(0, 3))
    });
  });

  test('skips teams whose names exist and adds the rest with new join codes', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      {
        teams: [
          { name: 'team en', language: 'es', row: 1 },
          { name: 'Team Fr', language: 'ES', row: 2 }
        ]
      },
      { sections: ['teams'] }
    );

    expect(summary.teams).toEqual({ added: ['Team Fr'], skipped: ['team en'], removed: 0 });
    expect(await teamLanguages(eventId)).toEqual([
      ['Team En', 'en'],
      ['Team Es', 'es'],
      ['Team Fr', 'es']
    ]);
    const codes: { join_code: string }[] = await sql`SELECT join_code FROM teams WHERE event_id = ${eventId}`;
    expect(new Set(codes.map((c) => c.join_code)).size).toBe(3);
  });

  test('appends questions and their slides after the existing ones (#25)', async () => {
    const { eventId, owner } = await makeEvent();
    // A slide after the last question stays before the added ones.
    await sql`
      INSERT INTO slides (id, event_id, number, content) VALUES (${`${eventId}-end`}, ${eventId}, 2, 'Was at the end')
    `;

    const summary = await run(
      eventId,
      owner.id,
      {
        questions: [question('Second', ['en', 'es']), question('Third', ['en', 'es'], 2)],
        slides: [fileSlide('Rules', 1), fileSlide('Break', 2, 'pause', 300), fileSlide('Bye', 3)]
      },
      { sections: ['questions'] }
    );

    expect(summary.questions).toEqual({ added: 2, removed: 0, firstNumber: 2, slidesAdded: 3, slidesRemoved: 0 });
    const questions: { number: number; prompt: string }[] = await sql`
      SELECT q.number, t.prompt FROM questions q JOIN translations t ON t.question_id = q.id
      JOIN languages l ON l.id = t.language_id WHERE q.event_id = ${eventId} AND l.code = 'en' ORDER BY q.number
    `;
    expect(questions.map((q) => [q.number, q.prompt])).toEqual([
      [1, 'First (en)'],
      [2, 'Second (en)'],
      [3, 'Third (en)']
    ]);
    expect((await listSlides(eventId)).map((s) => [s.number, s.type, s.content, s.seconds, s.beforeQuestion])).toEqual([
      [1, 'slide', 'Welcome', 0, 1],
      [2, 'slide', 'Was at the end', 0, 2],
      [3, 'slide', 'Rules', 0, 2],
      [4, 'pause', 'Break', 300, 3],
      [5, 'slide', 'Bye', 0, null]
    ]);
  });

  test('needs the event’s languages when Languages isn’t imported', async () => {
    const { eventId, owner } = await makeEvent();

    const missing = await rejection(
      run(eventId, owner.id, { questions: [question('Q', ['en'])] }, { sections: ['questions'] })
    );
    expect(missing.status).toBe(400);
    expect(missing.message).toContain('missing the translation for es');

    const unknown = await rejection(
      run(
        eventId,
        owner.id,
        { languages: [{ code: 'fr', name: 'French' }], teams: [{ name: 'X', language: 'fr', row: 3 }] },
        {
          sections: ['teams']
        }
      )
    );
    expect(unknown.message).toContain('Teams, row 3');
  });

  test('a dry run saves nothing', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      { questions: [question('More', ['en', 'es'])], slides: [fileSlide('More', 1)] },
      { sections: ['questions'], dryRun: true }
    );

    expect(summary).toMatchObject({ saved: false, questions: { added: 1, slidesAdded: 1, slidesRemoved: 0 } });
    const [{ count }] = (await sql`SELECT COUNT(*)::int AS count FROM slides WHERE event_id = ${eventId}`) as [
      { count: number }
    ];
    expect(count).toBe(1);
  });

  test('sets the event’s name', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(eventId, owner.id, { event: { name: 'Renamed' } }, { sections: ['event'] });

    expect(summary.event!.changes.map((c) => c.field)).toEqual(['name']);
    const [event]: { name: string }[] = await sql`SELECT name FROM events WHERE id = ${eventId}`;
    expect(event).toEqual({ name: 'Renamed' });
  });
});

describe.skipIf(!hasLocalDatabase)('importEventFile: permissions', () => {
  test('matches accounts by email, skips unknown ones, and follows the permissions page’s rules', async () => {
    const { eventId, owner } = await makeEvent();
    const judge = await makeUser('judge');
    const admin = await makeUser('admin');
    await sql`INSERT INTO permissions (user_id, event_id, role_id) VALUES (${admin.id}, ${eventId}, 'judge')`;

    const summary = await run(
      eventId,
      owner.id,
      {
        permissions: [
          { email: judge.email.toUpperCase().toLowerCase(), role: 'judge' },
          { email: admin.email, role: 'admin' },
          { email: 'nobody-here@example.com', role: 'judge' },
          { email: owner.email, role: 'judge' }
        ]
      },
      { sections: ['permissions'] }
    );

    expect(summary.permissions).toMatchObject({
      added: [{ email: judge.email, role: 'judge' }],
      changed: [{ email: admin.email, from: 'judge', to: 'admin' }],
      skipped: [
        { email: 'nobody-here@example.com', reason: 'No account has this email.' },
        { email: owner.email, reason: 'Your own role doesn’t change.' }
      ]
    });
    const rows: { user_id: string; role_id: string }[] =
      await sql`SELECT user_id, role_id FROM permissions WHERE event_id = ${eventId}`;
    expect(Object.fromEntries(rows.map((r) => [r.user_id, r.role_id]))).toEqual({
      [owner.id]: 'owner',
      [judge.id]: 'judge',
      [admin.id]: 'admin'
    });
  });

  test('never makes a second owner, and a replace keeps the owner and the importer', async () => {
    const { eventId, owner } = await makeEvent();
    const admin = await makeUser('admin');
    const judge = await makeUser('judge');
    const other = await makeUser('other');
    await sql`
      INSERT INTO permissions (user_id, event_id, role_id) VALUES
        (${admin.id}, ${eventId}, 'admin'), (${judge.id}, ${eventId}, 'judge')
    `;

    const summary = await run(
      eventId,
      admin.id,
      { permissions: [{ email: other.email, role: 'owner' }] },
      {
        sections: ['permissions'],
        replace: true
      }
    );

    expect(summary.permissions!.skipped).toEqual([
      { email: other.email, reason: expect.stringContaining('one owner') }
    ]);
    expect(summary.permissions!.removed).toEqual([{ email: judge.email, role: 'judge' }]);
    const rows: { user_id: string }[] =
      await sql`SELECT user_id FROM permissions WHERE event_id = ${eventId} ORDER BY role_id`;
    expect(rows.map((r) => r.user_id).sort()).toEqual([owner.id, admin.id].sort());
  });
});

describe.skipIf(!hasLocalDatabase)('importEventFile: replacing', () => {
  test('replaces only the checked sections; replacing questions replaces their slides (#25)', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      { questions: [question('New', ['en', 'es'])], slides: [fileSlide('S', 2)], teams: [] },
      {
        sections: ['questions'],
        replace: true
      }
    );

    expect(summary.questions).toEqual({ added: 1, removed: 1, firstNumber: 1, slidesAdded: 1, slidesRemoved: 1 });
    expect(summary.teams).toBeUndefined();
    expect((await listSlides(eventId)).map((s) => [s.content, s.beforeQuestion])).toEqual([['S', null]]);
    const [{ count }] = (await sql`SELECT COUNT(*)::int AS count FROM teams WHERE event_id = ${eventId}`) as [
      { count: number }
    ];
    expect(count).toBe(2);
  });

  test('replacing teams removes the old ones', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      { teams: [{ name: 'Only', language: 'en', row: 1 }] },
      {
        sections: ['teams'],
        replace: true
      }
    );

    expect(summary.teams).toEqual({ added: ['Only'], skipped: [], removed: 2 });
    expect(await teamLanguages(eventId)).toEqual([['Only', 'en']]);
  });

  test('keeps languages by code, taking the file’s names, so teams keep them', async () => {
    const { eventId, owner, languageId } = await makeEvent();
    const esId = languageId('es');

    await run(
      eventId,
      owner.id,
      { languages: [english, { code: 'es', name: 'Español' }] },
      { sections: ['languages'], replace: true }
    );

    const [es]: { id: string; name: string }[] =
      await sql`SELECT id, name FROM languages WHERE event_id = ${eventId} AND code = 'es'`;
    expect(es).toEqual({ id: esId, name: 'Español' });
  });

  test('takes the file’s colors, and keeps a language’s own when the file gives none (#8)', async () => {
    const { eventId, owner } = await makeEvent();

    await run(
      eventId,
      owner.id,
      { languages: [english, { ...spanish, color: '#123456' }] },
      { sections: ['languages'], replace: true }
    );

    expect(await colors(eventId)).toEqual({ en: LANGUAGE_COLORS[0], es: '#123456' });
  });

  test('asks where teams on a dropped language go (#88), then moves them', async () => {
    const { eventId, owner, teamId } = await makeEvent();
    const file = { languages: [english, { code: 'fr', name: 'French' }] };

    const preview = await run(eventId, owner.id, file, { sections: ['languages'], replace: true, dryRun: true });
    expect(preview.missingLanguages).toEqual([
      { code: 'es', name: 'Spanish', teamCount: 1, teams: [{ id: teamId('Team Es'), number: 2, name: 'Team Es' }] }
    ]);
    expect(preview.languageChoices.map((l) => l.code)).toEqual(['en', 'fr']);

    const error = await rejection(run(eventId, owner.id, file, { sections: ['languages'], replace: true }));
    expect(error.status).toBe(409);
    expect(await teamLanguages(eventId)).toEqual([
      ['Team En', 'en'],
      ['Team Es', 'es']
    ]);

    await run(eventId, owner.id, file, {
      sections: ['languages'],
      replace: true,
      teamLanguages: { [teamId('Team Es')]: 'fr' }
    });
    expect(await teamLanguages(eventId)).toEqual([
      ['Team En', 'en'],
      ['Team Es', 'fr']
    ]);
    const translations: { code: string }[] = await sql`
      SELECT l.code FROM translations t JOIN languages l ON l.id = t.language_id WHERE l.event_id = ${eventId}
    `;
    expect(translations.map((t) => t.code)).toEqual(['en']);
  });

  test('rejects a team language that isn’t in the file', async () => {
    const { eventId, owner, teamId } = await makeEvent();

    const error = await rejection(
      run(
        eventId,
        owner.id,
        { languages: [english] },
        { sections: ['languages'], replace: true, teamLanguages: { [teamId('Team Es')]: 'de' } }
      )
    );
    expect(error.status).toBe(400);
  });

  test('needs no mapping when the teams are replaced too', async () => {
    const { eventId, owner } = await makeEvent();

    await run(
      eventId,
      owner.id,
      { languages: [english], teams: [{ name: 'New', language: '', row: 1 }] },
      {
        sections: ['languages', 'teams'],
        replace: true
      }
    );

    expect(await teamLanguages(eventId)).toEqual([['New', 'en']]);
  });
});

describe.skipIf(!hasLocalDatabase)('importEventFile: the lock', () => {
  test('refuses while the run is in progress', async () => {
    const { eventId, owner } = await makeEvent();
    await sql`UPDATE runs SET status = 'paused' WHERE event_id = ${eventId}`;

    const preview = await run(eventId, owner.id, { event: { name: 'X' } }, { sections: ['event'], dryRun: true });
    expect(preview.lock).toEqual({ runInProgress: true, answerCount: 0 });

    const error = await rejection(run(eventId, owner.id, { event: { name: 'X' } }, { sections: ['event'] }));
    expect(error.status).toBe(423);
  });

  test('refuses while the event has answers, even with the run completed', async () => {
    const { eventId, owner, teamId } = await makeEvent();
    await addAnswer(eventId, teamId('Team En'));
    await sql`UPDATE runs SET status = 'completed' WHERE event_id = ${eventId}`;

    const error = await rejection(run(eventId, owner.id, { event: { name: 'X' } }, { sections: ['event'] }));
    expect(error.status).toBe(423);
    expect(error.details).toEqual({ lock: { runInProgress: false, answerCount: 1 } });
  });
});

describe.skipIf(!hasLocalDatabase)('importNewEvent', () => {
  const file = (ownerEmail: string, judgeEmail: string): EventFile => ({
    event: { name: 'From the file' },
    languages: [english],
    teams: [{ name: 'Team En', language: 'en', row: 1 }],
    questions: [question('First', ['en'])],
    permissions: [
      { email: ownerEmail, role: 'owner' },
      { email: judgeEmail, role: 'judge' }
    ]
  });

  test('creates the event under the given name, with the importer as owner and the file’s other permissions', async () => {
    const importer = await makeUser('importer');
    const other = await makeUser('other');
    const judge = await makeUser('judge');
    const { eventId, summary } = await importNewEvent(importer.id, 'Edited name', file(other.email, judge.email), {
      sections: ['event', 'languages', 'teams', 'questions', 'permissions']
    });

    events.push(eventId!);
    expect(summary.saved).toBe(true);
    expect(summary.permissions?.skipped.map((p) => p.email)).toEqual([other.email]);

    const [event] = await sql`SELECT name FROM events WHERE id = ${eventId}`;
    expect(event).toEqual({ name: 'Edited name' });

    const roles = await sql`SELECT user_id, role_id FROM permissions WHERE event_id = ${eventId} ORDER BY role_id`;
    expect(roles).toEqual([
      { user_id: judge.id, role_id: 'judge' },
      { user_id: importer.id, role_id: 'owner' }
    ]);

    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM questions WHERE event_id = ${eventId}`;
    expect(count).toBe(1);
    const [runRow] = await sql`SELECT status FROM runs WHERE event_id = ${eventId}`;
    expect(runRow.status).toBe('not_started');
  });

  test('a dry run creates nothing', async () => {
    const importer = await makeUser('importer');
    const before = await sql`SELECT COUNT(*)::int AS count FROM events`;
    const { eventId, summary } = await importNewEvent(importer.id, 'Dry', file(importer.email, importer.email), {
      sections: ['languages', 'questions'],
      dryRun: true
    });

    expect(eventId).toBeNull();
    expect(summary.questions?.added).toBe(1);
    expect(await sql`SELECT COUNT(*)::int AS count FROM events`).toEqual(before);
  });

  test('a failed import leaves no event behind', async () => {
    const importer = await makeUser('importer');
    const before = await sql`SELECT COUNT(*)::int AS count FROM events`;
    // Questions in a language neither the file nor the new event has.
    const broken: EventFile = { questions: [question('First', ['fr'])] };

    await expect(importNewEvent(importer.id, 'Broken', broken, { sections: ['questions'] })).rejects.toBeInstanceOf(
      HttpError
    );
    expect(await sql`SELECT COUNT(*)::int AS count FROM events`).toEqual(before);
  });
});

describe.skipIf(!hasLocalDatabase)('getEventFileData', () => {
  test('round-trips through the file', async () => {
    const { eventId, owner } = await makeEvent();
    const data = await getEventFileData(eventId, ['event', 'languages', 'teams', 'questions', 'permissions']);
    const { file } = parseEventFile(encodeEventFile(data));

    expect(file.languages).toEqual([
      { ...english, color: LANGUAGE_COLORS[0] },
      { ...spanish, color: LANGUAGE_COLORS[1] }
    ]);
    expect(file.teams!.map((t) => [t.name, t.language])).toEqual([
      ['Team En', 'en'],
      ['Team Es', 'es']
    ]);
    expect(file.permissions).toEqual([{ email: owner.email, role: 'owner' }]);
    expect(file.slides!.map(({ row: _row, ...slide }) => slide)).toEqual([
      { type: 'slide', content: 'Welcome', seconds: 0, beforeQuestion: 1 }
    ]);
    expect(file.questions!.map(({ row: _row, ...q }) => q)).toEqual([
      {
        type: 'P',
        maxPoints: 2,
        seconds: 30,
        translations: [
          { lang: 'en', prompt: 'First (en)', answer: 'A' },
          { lang: 'es', prompt: 'First (es)', answer: 'A' }
        ]
      }
    ]);
  });

  // What the questions page saves while a question is being written, and an empty slide from before #25 (the slides
  // page refuses one now; the old one didn't): two real events exported to files their import refused.
  test('an unfinished event exports to a file that imports back as it was', async () => {
    const { eventId, owner, languageId } = await makeEvent();
    // The real case: two blanks, an answer with no comma.
    const fillIn = (await createQuestion(eventId, { type: 'FB', maxPoints: 1, seconds: 30 }))!;
    const unwritten = (await createQuestion(eventId, { type: 'P', maxPoints: 2, seconds: 30 }))!;
    const untranslated = (await createQuestion(eventId, { type: 'TF', maxPoints: 1, seconds: 10 }))!;

    await addTranslation({
      questionId: fillIn.id,
      languageId: languageId('en'),
      prompt: 'Tied with a ____ of ____.',
      answer: 'Cart rope'
    });
    await addTranslation({
      questionId: fillIn.id,
      languageId: languageId('es'),
      prompt: 'Atado con ____.',
      answer: ''
    });
    await addTranslation({ questionId: unwritten.id, languageId: languageId('en'), prompt: '', answer: '' });
    await addTranslation({ questionId: untranslated.id, languageId: languageId('en'), prompt: 'True?', answer: '' });
    await sql`UPDATE slides SET content = '' WHERE event_id = ${eventId}`;

    const sections = ['languages', 'questions'] as const;
    const exported = await getEventFileData(eventId, [...sections]);
    const { file, warnings } = parseEventFile(encodeEventFile(exported));

    expect(warnings).toEqual([
      'Questions, row 10: the slide has no text in Prompt, so it shows an empty screen.',
      'Questions, row 13 (“Tied with a ____ of ____.”) (en): 2 blanks but 1 answer part: give one part per blank, separated by commas.',
      'Questions, row 13 (“Tied with a ____ of ____.”) (es): 1 blank but 0 answer parts: give one part per blank, separated by commas.',
      'Questions, row 13 (“Tied with a ____ of ____.”): the languages have different numbers of blanks (en: 2, es: 1). Every language needs the same number.',
      'Questions, row 15: the en Prompt is empty.',
      'Questions, row 16: the es Prompt is empty.',
      'Questions, row 18: the es Prompt is empty.'
    ]);

    const { eventId: copyId, summary } = await importNewEvent(owner.id, 'Copy', file, { sections: [...sections] });
    events.push(copyId!);
    expect(summary.questions).toMatchObject({ added: 4, slidesAdded: 1 });

    // The copy exports the same file: questions, points and the empty slide in their places.
    const ids = ({ slides, ...data }: Awaited<ReturnType<typeof getEventFileData>>) => ({
      ...data,
      slides: slides!.map(({ id: _id, beforeQuestionId: _beforeQuestionId, ...slide }) => slide)
    });
    const copied = ids(await getEventFileData(copyId!, [...sections]));

    expect(copied).toEqual(ids(exported));
    expect(copied.slides).toEqual([{ number: 1, type: 'slide', content: '', seconds: 0, beforeQuestion: 1 }]);
    expect(copied.questions!.map((q) => [q.type, q.maxPoints, q.translations.map((t) => t.prompt)])).toEqual([
      ['P', 2, ['First (en)', 'First (es)']],
      ['FB', 2, ['Tied with a ____ of ____.', 'Atado con ____.']],
      ['P', 2, ['', '']],
      ['TF', 1, ['True?', '']]
    ]);
  });
});
