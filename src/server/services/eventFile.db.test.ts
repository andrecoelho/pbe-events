// Event file import and export against a real database. Runs only when POSTGRES_URL is a local dev database
// (`mise run db`); CI has none, so it skips there. Each test builds its own throwaway event and users.
import { encodeEventFile, parseEventFile, type EventFile } from '@/server/eventFile';
import { HttpError } from '@/server/http/route';
import { getEventFileData, importEventFile, importNewEvent, type ImportOptions } from '@/server/services/eventFile';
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

// An event owned by a new user, with English and Spanish, a team on each, one question and one slide.
async function makeEvent() {
  const eventId = `test-event-file-${Bun.randomUUIDv7()}`;
  events.push(eventId);
  const owner = await makeUser('owner');

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Event file test')`;
  await sql`INSERT INTO runs (event_id, status, grace_period) VALUES (${eventId}, 'not_started', 2)`;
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
      slides: [{ content: 'Welcome' }],
      questions: [question('First', ['en', 'es'])]
    },
    { sections: ['languages', 'teams', 'slides', 'questions'] }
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

describe.skipIf(!isLocalDatabase())('importEventFile: adding (the default)', () => {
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

  test('appends questions and slides after the existing ones', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      {
        questions: [question('Second', ['en', 'es']), question('Third', ['en', 'es'], 2)],
        slides: [{ content: 'Rules' }]
      },
      { sections: ['questions', 'slides'] }
    );

    expect(summary.questions).toEqual({ added: 2, removed: 0, firstNumber: 2 });
    const questions: { number: number; prompt: string }[] = await sql`
      SELECT q.number, t.prompt FROM questions q JOIN translations t ON t.question_id = q.id
      JOIN languages l ON l.id = t.language_id WHERE q.event_id = ${eventId} AND l.code = 'en' ORDER BY q.number
    `;
    expect(questions.map((q) => [q.number, q.prompt])).toEqual([
      [1, 'First (en)'],
      [2, 'Second (en)'],
      [3, 'Third (en)']
    ]);
    const slides: { number: number; content: string }[] = await sql`
      SELECT number, content FROM slides WHERE event_id = ${eventId} ORDER BY number
    `;
    expect(slides.map((s) => [s.number, s.content])).toEqual([
      [1, 'Welcome'],
      [2, 'Rules']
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
      { slides: [{ content: 'More' }] },
      { sections: ['slides'], dryRun: true }
    );

    expect(summary).toMatchObject({ saved: false, slides: { added: 1, removed: 0 } });
    const [{ count }] = (await sql`SELECT COUNT(*)::int AS count FROM slides WHERE event_id = ${eventId}`) as [
      { count: number }
    ];
    expect(count).toBe(1);
  });

  test('sets the event’s name and title remarks', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      { event: { name: 'Renamed', titleRemarks: 'Hello' } },
      { sections: ['event'] }
    );

    expect(summary.event!.changes.map((c) => c.field)).toEqual(['name', 'titleRemarks']);
    const [event]: { name: string; title_remarks: string }[] =
      await sql`SELECT name, title_remarks FROM events WHERE id = ${eventId}`;
    expect(event).toEqual({ name: 'Renamed', title_remarks: 'Hello' });
  });
});

describe.skipIf(!isLocalDatabase())('importEventFile: permissions', () => {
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

describe.skipIf(!isLocalDatabase())('importEventFile: replacing', () => {
  test('replaces only the checked sections', async () => {
    const { eventId, owner } = await makeEvent();

    const summary = await run(
      eventId,
      owner.id,
      { questions: [question('New', ['en', 'es'])], slides: [{ content: 'S' }] },
      {
        sections: ['questions'],
        replace: true
      }
    );

    expect(summary.questions).toEqual({ added: 1, removed: 1, firstNumber: 1 });
    expect(summary.slides).toBeUndefined();
    const [{ count }] = (await sql`SELECT COUNT(*)::int AS count FROM slides WHERE event_id = ${eventId}`) as [
      { count: number }
    ];
    expect(count).toBe(1);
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

describe.skipIf(!isLocalDatabase())('importEventFile: the lock', () => {
  test('refuses while the run is in progress', async () => {
    const { eventId, owner } = await makeEvent();
    await sql`UPDATE runs SET status = 'paused' WHERE event_id = ${eventId}`;

    const preview = await run(
      eventId,
      owner.id,
      { slides: [{ content: 'X' }] },
      { sections: ['slides'], dryRun: true }
    );
    expect(preview.lock).toEqual({ runInProgress: true, answerCount: 0 });

    const error = await rejection(run(eventId, owner.id, { slides: [{ content: 'X' }] }, { sections: ['slides'] }));
    expect(error.status).toBe(423);
  });

  test('refuses while the event has answers, even with the run completed', async () => {
    const { eventId, owner, teamId } = await makeEvent();
    await addAnswer(eventId, teamId('Team En'));
    await sql`UPDATE runs SET status = 'completed' WHERE event_id = ${eventId}`;

    const error = await rejection(run(eventId, owner.id, { slides: [{ content: 'X' }] }, { sections: ['slides'] }));
    expect(error.status).toBe(423);
    expect(error.details).toEqual({ lock: { runInProgress: false, answerCount: 1 } });
  });
});

describe.skipIf(!isLocalDatabase())('importNewEvent', () => {
  const file = (ownerEmail: string, judgeEmail: string): EventFile => ({
    event: { name: 'From the file', titleRemarks: 'Remarks' },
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

    const [event] = await sql`SELECT name, title_remarks FROM events WHERE id = ${eventId}`;
    expect(event).toEqual({ name: 'Edited name', title_remarks: 'Remarks' });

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

describe.skipIf(!isLocalDatabase())('getEventFileData', () => {
  test('round-trips through the file', async () => {
    const { eventId, owner } = await makeEvent();
    const data = await getEventFileData(eventId, ['event', 'languages', 'teams', 'slides', 'questions', 'permissions']);
    const { file } = parseEventFile(encodeEventFile(data));

    expect(file.languages).toEqual([english, spanish]);
    expect(file.teams!.map((t) => [t.name, t.language])).toEqual([
      ['Team En', 'en'],
      ['Team Es', 'es']
    ]);
    expect(file.permissions).toEqual([{ email: owner.email, role: 'owner' }]);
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
});
