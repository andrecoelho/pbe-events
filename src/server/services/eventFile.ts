// Importing and exporting the event file (src/server/eventFile.ts). Callers check permissions first.
import {
  checkQuestionLanguages,
  type EventFile,
  type EventFileData,
  type LanguageDefinition,
  type SectionName
} from '@/server/eventFile';
import { badRequest, conflict, locked } from '@/server/http/route';
import { roleChangeError, type Role } from '@/server/services/permissions';
import { nextLanguageColor } from '@/languageColors';
import { syncBlankPoints } from '@/server/services/questions';
import { listSlides, renumberSlides } from '@/server/services/slides';
import { insertEvent } from '@/server/services/events';
import { importLock } from '@/server/services/runs';
import { sql } from 'bun';

type Tx = Bun.TransactionSQL;

// The sections of an event, as the event file writes them.
export async function getEventFileData(eventId: string, sections: SectionName[]): Promise<EventFileData> {
  const want = new Set(sections);
  const data: EventFileData = {};

  if (want.has('event')) {
    const [event]: { name: string }[] = await sql`SELECT name FROM events WHERE id = ${eventId}`;
    data.event = { name: event?.name ?? '' };
  }

  if (want.has('languages')) {
    data.languages = await sql`SELECT code, name, color FROM languages WHERE event_id = ${eventId} ORDER BY code`;
  }

  if (want.has('teams')) {
    data.teams = await sql`
      SELECT t.name, l.code AS language FROM teams t JOIN languages l ON l.id = t.language_id
      WHERE t.event_id = ${eventId} ORDER BY t.number
    `;
  }

  if (want.has('questions')) {
    data.slides = await listSlides(eventId);

    const questions: {
      id: string;
      number: number;
      type: 'P' | 'TF' | 'FB';
      max_points: number;
      seconds: number;
      true_false_answer: boolean | null;
    }[] = await sql`
      SELECT id, number, type, max_points, seconds, true_false_answer FROM questions
      WHERE event_id = ${eventId} ORDER BY number
    `;
    // Each question's translations in language code order, so exporting the same event gives the same file.
    const translations: {
      question_id: string;
      code: string;
      prompt: string;
      answer: string;
      clarification: string | null;
    }[] = await sql`
        SELECT t.question_id, l.code, t.prompt, t.answer, t.clarification
        FROM translations t
        JOIN questions q ON q.id = t.question_id
        JOIN languages l ON l.id = t.language_id
        WHERE q.event_id = ${eventId}
        ORDER BY l.code
      `;
    const byQuestion = Map.groupBy(translations, (t) => t.question_id);
    // A question not yet written in a language gets an empty row for it, like the questions page's empty cells: the
    // import needs every language, and a question without any row at all would drop out of the file.
    const codes: { code: string }[] = await sql`SELECT code FROM languages WHERE event_id = ${eventId} ORDER BY code`;

    data.questions = questions.map((q) => {
      const written = byQuestion.get(q.id) ?? [];

      return {
        number: q.number,
        type: q.type,
        ...(q.type === 'TF' ? { answer: q.true_false_answer ?? false } : {}),
        maxPoints: q.max_points,
        seconds: q.seconds,
        translations: codes.map(({ code }) => {
          const t = written.find((w) => w.code === code);

          return {
            lang: code,
            prompt: t?.prompt ?? '',
            ...(q.type === 'TF' ? {} : { answer: t?.answer ?? '' }),
            ...(t?.clarification ? { clarification: t.clarification } : {})
          };
        })
      };
    });
  }

  if (want.has('permissions')) {
    data.permissions = await sql`
      SELECT users.email, permissions.role_id AS role
      FROM permissions JOIN users ON users.id = permissions.user_id
      WHERE permissions.event_id = ${eventId}
      ORDER BY CASE permissions.role_id WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, users.email
    `;
  }

  return data;
}

export interface ImportOptions {
  // The sections to import; ones the file doesn't have are ignored.
  sections: SectionName[];
  // Replace what the checked sections hold instead of adding to it.
  replace?: boolean;
  // Per team (by id), the language code to move it to when replacing languages drops its own (#88).
  teamLanguages?: Record<string, string>;
  // Work out and return the summary without saving anything.
  dryRun?: boolean;
}

// A language a replace drops while teams that stay still use it.
export interface MissingLanguage {
  code: string;
  name: string;
  teamCount: number;
  // The teams still waiting for a language, by number.
  teams: { id: string; number: number; name: string }[];
}

// What the import adds, keeps, skips and removes: the dialog's preview, and the summary after saving.
export interface ImportSummary {
  saved: boolean;
  sections: SectionName[];
  replace: boolean;
  event?: { changes: { field: 'name'; from: string; to: string }[] };
  languages?: { added: LanguageDefinition[]; kept: LanguageDefinition[]; removed: LanguageDefinition[] };
  teams?: { added: string[]; skipped: string[]; removed: number };
  // Slides (#25) come with the questions.
  questions?: { added: number; removed: number; firstNumber: number; slidesAdded: number; slidesRemoved: number };
  permissions?: {
    added: { email: string; role: Role }[];
    changed: { email: string; from: Role; to: Role }[];
    unchanged: string[];
    skipped: { email: string; reason: string }[];
    removed: { email: string; role: Role }[];
  };
  // Teams whose language a replace drops, still needing a language (#88).
  missingLanguages: MissingLanguage[];
  // The languages a moved team can go to.
  languageChoices: LanguageDefinition[];
  // Why the import can't save yet: a run in progress, or answers to reset first.
  lock: { runInProgress: boolean; answerCount: number };
}

export const IMPORT_LOCKED_RUN = 'The event is running. Import once the run is completed or reset.';
export const importLockedAnswers = (count: number) =>
  `The event has ${count} recorded ${count === 1 ? 'answer' : 'answers'}. Reset the answers to import.`;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Imports the checked sections of the file, all or nothing. Adds by default: languages by code, teams by name
// (existing names skipped), questions and slides after the existing ones, permissions by email for existing
// accounts. Throws a 400 for a file that doesn't fit the event, a 423 while the event is running or has answers,
// and a 409 when a replace would leave teams on a dropped language that `teamLanguages` doesn't cover.
export async function importEventFile(
  eventId: string,
  userId: string,
  file: EventFile,
  options: ImportOptions
): Promise<ImportSummary> {
  checkedSections(file, options);

  return await sql.begin((tx) => importInto(tx, eventId, userId, file, options)).catch(dryRunSummary);
}

// Creates an event named `name` with the importer as its owner, and imports the checked sections into it, in one
// transaction: a file that fails to import leaves no event behind. The name wins over the file's Event name; the
// file's other permissions are added as for an existing event (another owner is skipped). A dry run creates
// nothing and answers with a null `eventId`.
export async function importNewEvent(
  userId: string,
  name: string,
  file: EventFile,
  options: Omit<ImportOptions, 'replace' | 'teamLanguages'>
): Promise<{ eventId: string | null; summary: ImportSummary }> {
  checkedSections(file, options);

  const eventId = Bun.randomUUIDv7();
  const named: EventFile = file.event ? { ...file, event: { ...file.event, name } } : file;
  const summary = await sql
    .begin(async (tx) => {
      await insertEvent(tx, eventId, userId, name);
      return await importInto(tx, eventId, userId, named, options);
    })
    .catch(dryRunSummary);

  return { eventId: summary.saved ? eventId : null, summary };
}

// The checked sections the file has; a 400 when that leaves none.
function checkedSections(file: EventFile, options: ImportOptions) {
  const sections = options.sections.filter((name) => file[name] !== undefined);

  if (sections.length === 0) {
    throw badRequest('Choose at least one section of the file to import.');
  }

  return sections;
}

// Plans the import inside the transaction and, unless it's a dry run (thrown as DryRun to roll back) or locked,
// applies it.
async function importInto(
  tx: Tx,
  eventId: string,
  userId: string,
  file: EventFile,
  options: ImportOptions
): Promise<ImportSummary> {
  const sections = checkedSections(file, options);
  const has = (name: SectionName) => sections.includes(name);
  const replace = options.replace ?? false;
  const summary = await plan(tx, eventId, userId, file, { ...options, sections, replace }, has);

  if (options.dryRun) {
    throw new DryRun(summary);
  }

  if (summary.lock.runInProgress) {
    throw locked(IMPORT_LOCKED_RUN, { lock: summary.lock });
  }

  if (summary.lock.answerCount > 0) {
    throw locked(importLockedAnswers(summary.lock.answerCount), { lock: summary.lock });
  }

  if (summary.missingLanguages.length > 0) {
    const names = summary.missingLanguages.map((l) => `${l.name} (${l.code})`).join(', ');

    throw conflict(`Choose a language for the teams on ${names}, which the file leaves out.`, {
      missingLanguages: summary.missingLanguages,
      languageChoices: summary.languageChoices
    });
  }

  await apply(tx, eventId, userId, file, { ...options, sections, replace }, has);
  summary.saved = true;

  return summary;
}

// Thrown to roll back a dry run, carrying its summary.
class DryRun extends Error {
  constructor(readonly summary: ImportSummary) {
    super('Dry run');
  }
}

// A rolled-back dry run is no error: it answers with its summary.
function dryRunSummary(error: unknown): ImportSummary {
  if (error instanceof DryRun) {
    return error.summary;
  }

  throw error;
}

interface Current {
  languages: { id: string; code: string; name: string; color: string }[];
  teams: { id: string; number: number; name: string; language_id: string }[];
  // The languages after the import: code to id, or null for one it creates; color null for one to pick (#8).
  finalLanguages: Map<string, { code: string; name: string; color: string | null; id: string | null }>;
}

async function readCurrent(
  tx: Tx,
  eventId: string,
  file: EventFile,
  replace: boolean,
  has: (n: SectionName) => boolean
) {
  // Locks the event's languages so teams can't move onto one mid-import.
  const languages: Current['languages'] = await tx`
    SELECT id, code, name, color FROM languages WHERE event_id = ${eventId} ORDER BY code FOR UPDATE
  `;
  const teams: Current['teams'] = await tx`
    SELECT id, number, name, language_id FROM teams WHERE event_id = ${eventId} ORDER BY number
  `;
  const finalLanguages: Current['finalLanguages'] = new Map();

  if (!(has('languages') && replace)) {
    for (const language of languages) {
      finalLanguages.set(language.code.toLowerCase(), { ...language });
    }
  }

  if (has('languages')) {
    for (const language of file.languages!) {
      const existing = languages.find((l) => same(l.code, language.code));

      if (!finalLanguages.has(language.code.toLowerCase())) {
        // A replace takes the file's names and colors; adding keeps the existing ones.
        finalLanguages.set(language.code.toLowerCase(), {
          code: existing?.code ?? language.code,
          name: language.name,
          color: language.color ?? existing?.color ?? null,
          id: existing?.id ?? null
        });
      }
    }
  }

  return { languages, teams, finalLanguages };
}

// The language code a team row asks for, as the event will spell it.
function teamLanguage(team: NonNullable<EventFile['teams']>[number], current: Current) {
  if (!team.language) {
    if (current.finalLanguages.size === 1) {
      return [...current.finalLanguages.values()][0]!.code;
    }

    throw badRequest(
      `Teams, row ${team.row}: “${team.name}” needs a Language (the code of one of the event’s languages).`
    );
  }

  const language = current.finalLanguages.get(team.language.toLowerCase());

  if (!language) {
    throw badRequest(
      `Teams, row ${team.row}: “${team.name}” uses the language “${team.language}”, which isn’t in [Languages] or the event.`
    );
  }

  return language.code;
}

// The questions with their languages checked: every question needs the file's languages when they're imported,
// otherwise the event's.
function checkedQuestions(file: EventFile, current: Current, has: (n: SectionName) => boolean) {
  const known = [...current.finalLanguages.values()].map((l) => l.code);
  const required = has('languages')
    ? file.languages!.map((l) => current.finalLanguages.get(l.code.toLowerCase())!.code)
    : known;

  if (known.length === 0) {
    throw badRequest('The event has no languages yet: import the Languages section with the questions.');
  }

  try {
    return checkQuestionLanguages(file.questions!, required, known);
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : String(error));
  }
}

async function plan(
  tx: Tx,
  eventId: string,
  userId: string,
  file: EventFile,
  options: ImportOptions & { replace: boolean },
  has: (n: SectionName) => boolean
): Promise<ImportSummary> {
  const { replace, sections } = options;
  const current = await readCurrent(tx, eventId, file, replace, has);
  const summary: ImportSummary = {
    saved: false,
    sections,
    replace,
    missingLanguages: [],
    languageChoices: [...current.finalLanguages.values()].map(({ code, name }) => ({ code, name })),
    lock: await importLock(eventId, tx)
  };

  if (has('event')) {
    const [event]: { name: string }[] = await tx`SELECT name FROM events WHERE id = ${eventId}`;
    const changes: NonNullable<ImportSummary['event']>['changes'] = [];

    if (file.event!.name && file.event!.name !== event!.name) {
      changes.push({ field: 'name', from: event!.name, to: file.event!.name });
    }

    summary.event = { changes };
  }

  if (has('languages')) {
    const toDefinition = ({ code, name }: LanguageDefinition) => ({ code, name });

    summary.languages = {
      added: file.languages!.filter((l) => !current.languages.some((e) => same(e.code, l.code))).map(toDefinition),
      kept: current.languages.filter((e) => file.languages!.some((l) => same(e.code, l.code))).map(toDefinition),
      removed: replace
        ? current.languages.filter((e) => !file.languages!.some((l) => same(e.code, l.code))).map(toDefinition)
        : []
    };

    // Teams on a dropped language need another, unless the import replaces the teams too (#88).
    if (replace && !has('teams')) {
      for (const language of current.languages.filter((e) => !file.languages!.some((l) => same(e.code, l.code)))) {
        const teams = current.teams.filter((t) => t.language_id === language.id);

        for (const team of teams) {
          const target = options.teamLanguages?.[team.id];

          if (target !== undefined && !current.finalLanguages.has(target.toLowerCase())) {
            throw badRequest(`Language "${target}" is not in the file`);
          }
        }

        const waiting = teams.filter((t) => options.teamLanguages?.[t.id] === undefined);

        if (waiting.length > 0) {
          summary.missingLanguages.push({
            code: language.code,
            name: language.name,
            teamCount: waiting.length,
            teams: waiting.map(({ id, number, name }) => ({ id, number, name }))
          });
        }
      }
    }
  }

  if (has('teams')) {
    const added: string[] = [];
    const skipped: string[] = [];

    for (const team of file.teams!) {
      teamLanguage(team, current);

      if (!replace && current.teams.some((t) => same(t.name, team.name))) {
        skipped.push(team.name);
      } else {
        added.push(team.name);
      }
    }

    summary.teams = { added, skipped, removed: replace ? current.teams.length : 0 };
  }

  if (has('questions')) {
    checkedQuestions(file, current, has);

    const [{ count, max, slides }] = (await tx`
      SELECT COUNT(*)::int AS count, COALESCE(MAX(number), 0)::int AS max,
        (SELECT COUNT(*)::int FROM slides WHERE event_id = ${eventId}) AS slides
      FROM questions WHERE event_id = ${eventId}
    `) as [{ count: number; max: number; slides: number }];

    summary.questions = {
      added: file.questions!.length,
      removed: replace ? count : 0,
      firstNumber: replace ? 1 : max + 1,
      slidesAdded: file.slides?.length ?? 0,
      slidesRemoved: replace ? slides : 0
    };
  }

  if (has('permissions')) {
    const { writes: _writes, ...permissions } = await planPermissions(tx, eventId, userId, file.permissions!, replace);
    summary.permissions = permissions;
  }

  return summary;
}

async function planPermissions(
  tx: Tx,
  eventId: string,
  userId: string,
  rows: NonNullable<EventFile['permissions']>,
  replace: boolean
) {
  const users: { id: string; email: string }[] =
    rows.length === 0
      ? []
      : await tx`SELECT id, email FROM users WHERE lower(email) IN ${sql(rows.map((r) => r.email))}`;
  const current: { user_id: string; email: string; role_id: Role }[] = await tx`
    SELECT p.user_id, u.email, p.role_id FROM permissions p JOIN users u ON u.id = p.user_id
    WHERE p.event_id = ${eventId}
  `;
  const result: NonNullable<ImportSummary['permissions']> & { writes: { userId: string; role: Role | null }[] } = {
    added: [],
    changed: [],
    unchanged: [],
    skipped: [],
    removed: [],
    writes: []
  };
  const listed = new Set<string>();

  for (const row of rows) {
    const user = users.find((u) => same(u.email, row.email));

    if (!user) {
      result.skipped.push({ email: row.email, reason: 'No account has this email.' });
      continue;
    }

    listed.add(user.id);

    const role = current.find((p) => p.user_id === user.id)?.role_id ?? null;

    if (role === row.role) {
      result.unchanged.push(row.email);
      continue;
    }

    if (user.id === userId) {
      result.skipped.push({ email: row.email, reason: 'Your own role doesn’t change.' });
      continue;
    }

    const error = roleChangeError(role, row.role);

    if (error) {
      result.skipped.push({ email: row.email, reason: error });
      continue;
    }

    if (role) {
      result.changed.push({ email: row.email, from: role, to: row.role });
    } else {
      result.added.push({ email: row.email, role: row.role });
    }

    result.writes.push({ userId: user.id, role: row.role });
  }

  if (replace) {
    for (const permission of current.filter((p) => !listed.has(p.user_id))) {
      // The importer and the owner stay.
      if (permission.user_id === userId || roleChangeError(permission.role_id, null)) {
        continue;
      }

      result.removed.push({ email: permission.email, role: permission.role_id });
      result.writes.push({ userId: permission.user_id, role: null });
    }
  }

  return result;
}

async function apply(
  tx: Tx,
  eventId: string,
  userId: string,
  file: EventFile,
  options: ImportOptions & { replace: boolean },
  has: (n: SectionName) => boolean
) {
  const { replace } = options;
  const current = await readCurrent(tx, eventId, file, replace, has);

  // Deleting questions also deletes their translations (the lock means they have no answers), and their slides.
  if (has('questions') && replace) {
    await tx`DELETE FROM slides WHERE event_id = ${eventId}`;
    await tx`DELETE FROM questions WHERE event_id = ${eventId}`;
  }

  if (has('teams') && replace) {
    await tx`DELETE FROM teams WHERE event_id = ${eventId}`;
  }

  if (has('languages')) {
    for (const language of current.finalLanguages.values()) {
      // A language the file gives no color gets one the event's other languages don't have.
      language.color ??= nextLanguageColor(
        [...current.finalLanguages.values()].flatMap((other) => (other.color ? [other.color] : []))
      );

      if (language.id === null) {
        language.id = Bun.randomUUIDv7();
        await tx`
          INSERT INTO languages (id, code, name, color, event_id)
          VALUES (${language.id}, ${language.code}, ${language.name}, ${language.color}, ${eventId})
        `;
      } else if (replace) {
        await tx`
          UPDATE languages SET name = ${language.name}, color = ${language.color}
          WHERE id = ${language.id} AND (name, color) != (${language.name}, ${language.color})
        `;
      }
    }

    const dropped = replace ? current.languages.filter((l) => !current.finalLanguages.has(l.code.toLowerCase())) : [];

    if (dropped.length > 0) {
      const droppedIds = dropped.map((l) => l.id);

      if (!has('teams')) {
        for (const team of current.teams.filter((t) => droppedIds.includes(t.language_id))) {
          const target = current.finalLanguages.get(options.teamLanguages![team.id]!.toLowerCase())!;
          await tx`UPDATE teams SET language_id = ${target.id} WHERE id = ${team.id}`;
        }
      }

      // Their translations go with them, so Fill in the blank points are recounted (#63).
      await tx`DELETE FROM languages WHERE id IN ${sql(droppedIds)}`;
      await syncBlankPoints({ eventId }, tx);
    }
  }

  const languageId = (code: string) => current.finalLanguages.get(code.toLowerCase())!.id!;

  if (has('teams')) {
    const existing = replace ? [] : current.teams;

    for (const team of file.teams!) {
      if (existing.some((t) => same(t.name, team.name))) {
        continue;
      }

      // New teams get new join codes (the column's default).
      await tx`
        INSERT INTO teams (id, event_id, name, number, language_id)
        VALUES (${Bun.randomUUIDv7()}, ${eventId}, ${team.name},
          (SELECT COALESCE(MAX(number), 0) + 1 FROM teams WHERE event_id = ${eventId}),
          ${languageId(teamLanguage(team, current))})
      `;
    }
  }

  if (has('questions')) {
    const [{ max }] = (await tx`
      SELECT COALESCE(MAX(number), 0)::int AS max FROM questions WHERE event_id = ${eventId}
    `) as [{ max: number }];

    const questionIds: string[] = [];

    for (const [index, question] of checkedQuestions(file, current, has).entries()) {
      const questionId = Bun.randomUUIDv7();
      questionIds.push(questionId);

      await tx`
        INSERT INTO questions (id, number, type, max_points, seconds, true_false_answer, event_id)
        VALUES (${questionId}, ${max + index + 1}, ${question.type}, ${question.maxPoints}, ${question.seconds},
          ${question.type === 'TF' ? question.answer : null}, ${eventId})
      `;

      for (const translation of question.translations) {
        await tx`
          INSERT INTO translations (id, prompt, answer, clarification, language_id, question_id)
          VALUES (${Bun.randomUUIDv7()}, ${translation.prompt}, ${translation.answer ?? ''},
            ${translation.clarification ?? null}, ${languageId(translation.lang)}, ${questionId})
        `;
      }
    }

    // Slides (#25): the event's slides after its last question stay before the added ones; the file's go before the
    // questions they came before in the file.
    if (questionIds.length > 0) {
      await tx`
        UPDATE slides SET before_question_id = ${questionIds[0]!}
        WHERE event_id = ${eventId} AND before_question_id IS NULL
      `;
    }

    for (const slide of file.slides ?? []) {
      await tx`
        INSERT INTO slides (id, event_id, number, type, content, seconds, before_question_id)
        VALUES (${Bun.randomUUIDv7()}, ${eventId},
          (SELECT COALESCE(MAX(number), 0) + 1 FROM slides WHERE event_id = ${eventId}), ${slide.type},
          ${slide.content}, ${slide.seconds}, ${questionIds[slide.beforeQuestion - 1] ?? null})
      `;
    }

    await renumberSlides(tx, eventId);
  }

  if (has('event')) {
    const { name } = file.event!;

    if (name) {
      await tx`UPDATE events SET name = ${name} WHERE id = ${eventId}`;
    }
  }

  if (has('permissions')) {
    const { writes } = await planPermissions(tx, eventId, userId, file.permissions!, replace);

    for (const write of writes) {
      if (write.role === null) {
        await tx`DELETE FROM permissions WHERE event_id = ${eventId} AND user_id = ${write.userId}`;
      } else {
        await tx`
          INSERT INTO permissions (user_id, event_id, role_id) VALUES (${write.userId}, ${eventId}, ${write.role})
          ON CONFLICT (user_id, event_id) DO UPDATE SET role_id = EXCLUDED.role_id
        `;
      }
    }
  }
}
