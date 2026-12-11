// The event file (docs/QUESTIONS_IMPORT_API.md): one CSV or TSV file that can hold a whole event, in sections.
// It starts with a `[PBE Event]` row and the format version, then each section is a marker row (`[Questions]`),
// a header row and data rows. Join codes, device tokens, answers and results are never in it.
import { encodeDelimited, parseDelimited, type Delimiter } from '@/delimited';
import { blankCountMismatch, fillInTheBlankPoints, translationProblem } from '@/fillInTheBlank';
import { interleave } from '@/activeItems';
import { parseColor } from '@/languageColors';
import {
  formatDuration,
  parseDuration,
  parsePositive,
  parseSlideType,
  parseTrueFalse,
  parseType,
  SLIDE_TYPE_LABELS,
  TYPE_LABELS
} from '@/frontend/app/pages/questions/questionsGrid';
import type { Role } from '@/server/services/permissions';
import { MAX_PAUSE_SECONDS, type QuestionType, type RunSlide, type SlideType } from '@/types';

export const EVENT_FILE_VERSION = 1;
export const EVENT_FILE_MARKER = '[PBE Event]';

// Slides (#25) are rows of the questions section.
export const SECTIONS = ['event', 'languages', 'teams', 'questions', 'permissions'] as const;
export type SectionName = (typeof SECTIONS)[number];

export const SECTION_TITLES: Record<SectionName, string> = {
  event: 'Event',
  languages: 'Languages',
  teams: 'Teams',
  questions: 'Questions',
  permissions: 'Permissions'
};

export interface LanguageDefinition {
  code: string;
  name: string;
  // #rrggbb (#8). Optional in a file: a language without one gets a color the event isn't using.
  color?: string;
}

export interface QuestionTranslation {
  lang: string;
  prompt: string;
  // Each language's answer, for P and FB questions. TF questions have one answer, on the question.
  answer?: string;
  clarification?: string;
}

export interface QuestionImport {
  type: QuestionType;
  // The answer of a TF question, the same in every language (#9). Other types leave it out.
  answer?: boolean;
  maxPoints: number;
  seconds: number;
  translations: QuestionTranslation[];
}

// A question as the file has it, with the row it starts on for messages.
export interface FileQuestion extends QuestionImport {
  row: number;
}

// A slide row of the questions section (#25): it comes right before the file's question number `beforeQuestion`
// (counted from 1 in the file), or after the last one when that's past the end.
export interface FileSlide {
  type: SlideType;
  content: string;
  seconds: number;
  beforeQuestion: number;
  row: number;
}

export interface EventFile {
  event?: { name?: string };
  languages?: LanguageDefinition[];
  // Language is a code as written in the file, or '' when the row leaves it out.
  teams?: { name: string; language: string; row: number }[];
  questions?: FileQuestion[];
  // Read from the questions section, so there whenever `questions` is.
  slides?: FileSlide[];
  permissions?: { email: string; role: Role }[];
}

// What a problem in the file is thrown as; the import route sends its message as a 400.
export class EventFileError extends Error {}

const fail = (message: string): never => {
  throw new EventFileError(message);
};

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9#/]/g, '');
const isBlank = (row: string[]) => row.every((cell) => cell.trim() === '');

// A long cell shortened for a message.
const hint = (text: string) => {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  return trimmed.length > 60 ? ` (“${trimmed.slice(0, 60)}…”)` : trimmed ? ` (“${trimmed}”)` : '';
};

// Tab or comma, told by the first line: a tab there means TSV. Semicolons are what some spreadsheets save as CSV.
export function detectDelimiter(text: string): Delimiter {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';

  if (firstLine.includes('\t')) {
    return '\t';
  }

  return firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
}

interface Row {
  // The spreadsheet row number, for messages.
  number: number;
  cells: string[];
}

interface RawSection {
  name: SectionName;
  row: number;
  rows: Row[];
}

// The columns a section understands: each column's header as written first, then other names it accepts.
type Columns<C extends string> = Record<C, string[]>;

function readHeader<C extends string>(
  section: RawSection,
  columns: Columns<C>,
  required: NoInfer<C>[],
  warnings: string[]
): { index: Map<C, number>; rows: Row[] } {
  const [header, ...rows] = section.rows;
  const title = SECTION_TITLES[section.name];

  if (!header) {
    return { index: new Map(), rows: [] };
  }

  const byName = new Map<string, C>();

  for (const [column, names] of Object.entries(columns) as [C, string[]][]) {
    for (const name of names) {
      byName.set(key(name), column);
    }
  }

  const index = new Map<C, number>();
  const unknown: string[] = [];

  header.cells.forEach((text, i) => {
    const column = byName.get(key(text));

    if (column && !index.has(column)) {
      index.set(column, i);
    } else if (text.trim() !== '') {
      unknown.push(text.trim());
    }
  });

  const missing = required.filter((column) => !index.has(column));

  if (missing.length > 0) {
    const names = (list: C[]) => list.map((column) => columns[column][0]).join(', ');
    fail(
      `${title}, row ${header.number}: the header row needs the columns ${names(required)} (missing ${names(missing)}).`
    );
  }

  if (unknown.length > 0) {
    warnings.push(`${title}: ignored the column${unknown.length === 1 ? '' : 's'} ${unknown.join(', ')}.`);
  }

  return { index, rows };
}

const cell = <C extends string>(row: Row, index: Map<C, number>, column: C) => {
  const at = index.get(column);
  return at === undefined ? '' : (row.cells[at] ?? '');
};

function splitSections(rows: string[][]): RawSection[] {
  const sections: RawSection[] = [];
  let current: RawSection | null = null;

  rows.forEach((cells, i) => {
    const number = i + 1;

    if (i === 0 || isBlank(cells)) {
      return;
    }

    const marker = cells[0]!.trim().match(/^\[(.+)\]$/);

    if (marker && cells.slice(1).every((c) => c.trim() === '')) {
      const name = SECTIONS.find((s) => key(SECTION_TITLES[s]) === key(marker[1]!));

      if (!name) {
        fail(
          `Row ${number}: “${marker[0]}” isn’t a section. The sections are ${SECTIONS.map((s) => `[${SECTION_TITLES[s]}]`).join(', ')}.`
        );
      }

      if (sections.some((s) => s.name === name)) {
        fail(`Row ${number}: the file has two [${SECTION_TITLES[name!]}] sections.`);
      }

      current = { name: name!, row: number, rows: [] };
      sections.push(current);
      return;
    }

    if (!current) {
      fail(`Row ${number}: data before the first section. Start each section with its name, like [Questions].`);
    }

    current!.rows.push({ number, cells });
  });

  return sections;
}

function parseEvent(section: RawSection, warnings: string[]): NonNullable<EventFile['event']> {
  const event: NonNullable<EventFile['event']> = {};
  // The header row (Field, Value) is optional.
  const rows = ['field', 'key'].includes(key(section.rows[0]?.cells[0] ?? '')) ? section.rows.slice(1) : section.rows;

  for (const row of rows) {
    const field = key(row.cells[0] ?? '');
    const value = (row.cells[1] ?? '').trim();

    if (field === 'name') {
      event.name = value;
    } else {
      warnings.push(`Event, row ${row.number}: ignored “${(row.cells[0] ?? '').trim()}” (the field is Name).`);
    }
  }

  return event;
}

function parseLanguages(section: RawSection, warnings: string[]): LanguageDefinition[] {
  const { index, rows } = readHeader(
    section,
    { code: ['Code'], name: ['Name'], color: ['Color', 'Colour'] },
    ['code', 'name'],
    warnings
  );
  const languages: LanguageDefinition[] = [];

  for (const row of rows) {
    const code = cell(row, index, 'code').trim();
    const name = cell(row, index, 'name').trim();

    if (!code || !name) {
      fail(`Languages, row ${row.number}: a language needs a code and a name.`);
    }

    if (languages.some((l) => l.code.toLowerCase() === code.toLowerCase())) {
      fail(`Languages, row ${row.number}: the language code “${code}” is listed twice.`);
    }

    const colorText = cell(row, index, 'color').trim();
    const color = colorText ? parseColor(colorText) : undefined;

    if (color === null) {
      fail(`Languages, row ${row.number}: “${colorText}” isn’t a color. Write it as #rrggbb, like #406dce.`);
    }

    languages.push({ code, name, ...(color ? { color } : {}) });
  }

  return languages;
}

function parseTeams(section: RawSection, warnings: string[]): NonNullable<EventFile['teams']> {
  const { index, rows } = readHeader(
    section,
    { name: ['Name', 'Team'], language: ['Language', 'Lang'] },
    ['name'],
    warnings
  );
  const teams: NonNullable<EventFile['teams']> = [];

  for (const row of rows) {
    const name = cell(row, index, 'name').trim();

    if (!name) {
      fail(`Teams, row ${row.number}: a team needs a name.`);
    }

    if (teams.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      fail(`Teams, row ${row.number}: the team “${name}” is listed twice.`);
    }

    teams.push({ name, language: cell(row, index, 'language').trim(), row: row.number });
  }

  return teams;
}

const ROLES: Role[] = ['owner', 'admin', 'judge'];

function parsePermissions(section: RawSection, warnings: string[]): NonNullable<EventFile['permissions']> {
  const { index, rows } = readHeader(section, { email: ['Email'], role: ['Role'] }, ['email', 'role'], warnings);
  const permissions: NonNullable<EventFile['permissions']> = [];

  for (const row of rows) {
    const email = cell(row, index, 'email').trim().toLowerCase();
    const role = cell(row, index, 'role').trim().toLowerCase() as Role;

    if (!email) {
      fail(`Permissions, row ${row.number}: a permission needs an email.`);
    }

    if (!ROLES.includes(role)) {
      fail(
        `Permissions, row ${row.number}: the role must be owner, admin or judge, not “${cell(row, index, 'role')}”.`
      );
    }

    if (permissions.some((p) => p.email === email)) {
      fail(`Permissions, row ${row.number}: ${email} is listed twice.`);
    }

    permissions.push({ email, role });
  }

  return permissions;
}

type QuestionColumn =
  | 'number'
  | 'type'
  | 'points'
  | 'seconds'
  | 'trueFalse'
  | 'language'
  | 'prompt'
  | 'answer'
  | 'clarification';

const QUESTION_COLUMNS: Columns<QuestionColumn> = {
  number: ['#', 'Number'],
  type: ['Type'],
  points: ['Points', 'Max points', 'Pts'],
  seconds: ['Seconds', 'Sec'],
  trueFalse: ['True/False', 'T/F', 'TrueFalse'],
  language: ['Language', 'Lang'],
  prompt: ['Prompt', 'Question'],
  answer: ['Answer'],
  clarification: ['Clarification']
};

export const QUESTION_HEADERS = Object.values(QUESTION_COLUMNS).map((names) => names[0]!);

// One row per question per language (the questions table's "Copy all" layout plus Clarification). Rows with the
// same # are one question; a row with no # belongs to the question above unless that one already has its language.
// A slide (#25) is one row of type Slide or Pause, its text in Prompt (every language in it), a pause slide's
// countdown in Seconds (m:ss or seconds); it comes before the next question.
function parseQuestions(section: RawSection, warnings: string[]): { questions: FileQuestion[]; slides: FileSlide[] } {
  const { index, rows } = readHeader(section, QUESTION_COLUMNS, ['type', 'seconds', 'language', 'prompt'], warnings);
  const groups: { number: string; rows: Row[] }[] = [];
  const slides: FileSlide[] = [];

  for (const row of rows) {
    const slideType = parseSlideType(cell(row, index, 'type'));

    if (slideType) {
      slides.push(parseSlide(row, index, slideType, groups.length + 1, warnings));
      // A row after a slide doesn't continue the question before it.
      groups.push({ number: '', rows: [] });
      continue;
    }

    const number = cell(row, index, 'number').trim();
    const language = cell(row, index, 'language').trim().toLowerCase();
    const last = groups.at(-1)?.rows.length ? groups.at(-1) : undefined;
    const continues =
      last &&
      (number
        ? last.number === number
        : !last.rows.some((r) => cell(r, index, 'language').trim().toLowerCase() === language));
    const group = continues ? last : number ? groups.find((g) => g.rows.length && g.number === number) : undefined;

    if (group) {
      group.rows.push(row);
    } else {
      groups.push({ number, rows: [row] });
    }
  }

  // Slides count the questions before them; the empty groups after slides aren't questions.
  const questions: FileQuestion[] = [];
  const questionIndex: number[] = [];

  for (const group of groups) {
    questionIndex.push(questions.length + 1);

    if (group.rows.length > 0) {
      questions.push(parseQuestion(group.rows, index, questions.length + 1, warnings));
    }
  }

  return {
    questions,
    slides: slides.map((slide) => ({
      ...slide,
      beforeQuestion: questionIndex[slide.beforeQuestion - 1] ?? questions.length + 1
    }))
  };
}

function parseSlide(
  row: Row,
  index: Map<QuestionColumn, number>,
  type: SlideType,
  group: number,
  warnings: string[]
): FileSlide {
  const content = cell(row, index, 'prompt').trim();
  const where = `Questions, row ${row.number}${hint(content)}`;

  // The slides page refuses an empty slide, but events from before #25 can have one, and their files must import.
  if (!content) {
    warnings.push(`${where}: the slide has no text in Prompt, so it shows an empty screen.`);
  }

  const secondsText = cell(row, index, 'seconds');
  const seconds = type === 'pause' ? parseDuration(secondsText) : 0;

  if (seconds === null || seconds > MAX_PAUSE_SECONDS) {
    fail(`${where}: a pause slide’s Seconds must be a time up to 99:59 (like 5:00), not “${secondsText.trim()}”.`);
  }

  // Which group it was in, for now: parseQuestions turns that into the question it comes before.
  return { type, content, seconds: seconds!, beforeQuestion: group, row: row.number };
}

function parseQuestion(rows: Row[], index: Map<QuestionColumn, number>, position: number, warnings: string[]) {
  const first = rows[0]!;
  const prompt = cell(first, index, 'prompt');
  const where = `Questions, row ${first.number}${hint(prompt)}`;

  // A question's own fields are the same on each of its rows; empty cells take the other rows' value.
  const shared = (column: QuestionColumn) => {
    const values = rows.map((row) => cell(row, index, column).trim()).filter((value) => value !== '');
    const distinct = [...new Set(values.map((value) => value.toLowerCase()))];

    if (distinct.length > 1) {
      fail(`${where}: its rows disagree on ${QUESTION_COLUMNS[column][0]} (${[...new Set(values)].join(', ')}).`);
    }

    return values[0] ?? '';
  };

  const typeText = shared('type');
  const type = parseType(typeText);

  if (!type) {
    fail(`${where}: “${typeText}” isn’t a type. Use Points, True/False or Fill in the blank (or P, TF, FB).`);
  }

  const seconds = parsePositive(shared('seconds'));

  if (seconds === null) {
    fail(`${where}: Seconds must be a positive number.`);
  }

  const pointsText = shared('points');
  const points = parsePositive(pointsText);

  if (type !== 'FB' ? points === null : pointsText !== '' && points === null) {
    fail(`${where}: Points must be a positive number.`);
  }

  const question: FileQuestion = {
    type: type!,
    maxPoints: points ?? 1,
    seconds: seconds!,
    translations: [],
    row: first.number
  };

  let trueFalse = type === 'TF' ? parseTrueFalse(shared('trueFalse')) : null;

  if (type === 'TF' && shared('trueFalse') && trueFalse === null) {
    fail(`${where}: True/False must be True or False, not “${shared('trueFalse')}”.`);
  }

  for (const row of rows) {
    const lang = cell(row, index, 'language').trim();
    const rowWhere = `Questions, row ${row.number}${hint(cell(row, index, 'prompt'))}`;
    const rowPrompt = cell(row, index, 'prompt').trim();
    let answer = cell(row, index, 'answer').trim();
    let clarification = cell(row, index, 'clarification').trim();

    if (!lang) {
      fail(`${rowWhere}: the row needs a Language.`);
    }

    if (question.translations.some((t) => t.lang.toLowerCase() === lang.toLowerCase())) {
      fail(`${rowWhere}: question ${position} has two ${lang} rows.`);
    }

    // An empty Prompt or Answer is a question still being written: the questions page saves it as it is, so the
    // file does too, with a warning.
    if (!rowPrompt) {
      warnings.push(`${rowWhere}: the ${lang} Prompt is empty.`);
    }

    if (type === 'TF') {
      // The questions table's copy puts a True/False question's clarification in Answer; a file may also put
      // the answer itself there.
      if (answer && trueFalse === null && parseTrueFalse(answer) !== null) {
        trueFalse = parseTrueFalse(answer);
      } else if (answer && !clarification) {
        clarification = answer;
      } else if (answer && parseTrueFalse(answer) !== trueFalse) {
        warnings.push(`${rowWhere}: ignored the Answer; a True/False question’s answer goes in True/False.`);
      }

      answer = '';
    } else if (!answer && rowPrompt && type !== 'FB') {
      // Fill in the blank says it below, as a missing answer part.
      warnings.push(`${rowWhere}: the ${lang} Answer is empty.`);
    }

    question.translations.push({
      lang,
      prompt: rowPrompt,
      ...(type === 'TF' ? {} : { answer }),
      ...(clarification ? { clarification } : {})
    });
  }

  if (type === 'TF') {
    if (trueFalse === null) {
      fail(`${where}: a True/False question needs True or False in the True/False column.`);
    }

    question.answer = trueFalse!;
  }

  // Fill in the blank: one answer part per blank, the same number of blanks in every language (#14), and 1 point
  // per blank (#63), whatever the file says. The questions page saves a question that breaks the first two and flags
  // it, so the file warns about them the same way (prompts not written yet are left out, as there).
  if (type === 'FB') {
    for (const translation of question.translations as { lang: string; prompt: string; answer: string }[]) {
      const problem = translation.prompt && translationProblem(translation.prompt, translation.answer);

      if (problem) {
        warnings.push(`${where} (${translation.lang}): ${problem}`);
      }
    }

    const mismatch = blankCountMismatch(question.translations as { lang: string; prompt: string }[]);

    if (mismatch) {
      warnings.push(
        `${where}: the languages have different numbers of blanks (${mismatch}). Every language needs the same number.`
      );
    }

    const blankPoints = fillInTheBlankPoints(question.translations.map((t) => t.prompt));

    if (points !== null && points !== blankPoints) {
      warnings.push(
        `${where}: ${blankPoints} ${blankPoints === 1 ? 'point' : 'points'}, not ${points}, since fill in the blank is 1 point per blank.`
      );
    }

    question.maxPoints = blankPoints;
  }

  return question;
}

// Reads an event file. Throws an EventFileError naming the row of the first problem.
export function parseEventFile(text: string): { file: EventFile; warnings: string[] } {
  const source = text.replace(/^﻿/, '');
  const rows = parseDelimited(source, detectDelimiter(source));
  const first = rows[0] ?? [];
  const warnings: string[] = [];

  if (first[0]?.trim().toLowerCase() !== EVENT_FILE_MARKER.toLowerCase()) {
    fail(
      `This isn’t an event file: its first row must be ${EVENT_FILE_MARKER} and the version (${EVENT_FILE_VERSION}). Start from an exported file.`
    );
  }

  const versionText = (first[1] ?? '').trim();
  const version = versionText === '' ? EVENT_FILE_VERSION : Number(versionText);

  if (!Number.isInteger(version) || version < 1) {
    fail(`Row 1: “${versionText}” isn’t a format version. Use ${EVENT_FILE_VERSION}.`);
  }

  if (version > EVENT_FILE_VERSION) {
    fail(`This file is format version ${version}, newer than this app reads (${EVENT_FILE_VERSION}).`);
  }

  const file: EventFile = {};

  for (const section of splitSections(rows)) {
    switch (section.name) {
      case 'event':
        file.event = parseEvent(section, warnings);
        break;
      case 'languages':
        file.languages = parseLanguages(section, warnings);
        break;
      case 'teams':
        file.teams = parseTeams(section, warnings);
        break;
      case 'questions':
        ({ questions: file.questions, slides: file.slides } = parseQuestions(section, warnings));
        break;
      case 'permissions':
        file.permissions = parsePermissions(section, warnings);
        break;
    }
  }

  if (SECTIONS.every((name) => file[name] === undefined)) {
    fail('The file has no sections. Add one, like [Questions] with its header row.');
  }

  return { file, warnings };
}

// How many entries each section the file has holds, in file-format order.
export function sectionCounts(file: EventFile) {
  return SECTIONS.filter((name) => file[name] !== undefined).map((name) => {
    const value = file[name]!;
    const count = Array.isArray(value) ? value.length : Object.keys(value).length;

    return { name, count };
  });
}

// Every question needs one translation in each language of `required`, and only languages of `known` (both by
// code, matched without case). Returns the questions with their codes as `known` spells them.
export function checkQuestionLanguages(questions: FileQuestion[], required: string[], known: string[]) {
  const spelling = new Map(known.map((code) => [code.toLowerCase(), code]));

  return questions.map((question) => {
    const where = `Questions, row ${question.row}${hint(question.translations[0]?.prompt ?? '')}`;
    const translations = question.translations.map((translation) => {
      const lang = spelling.get(translation.lang.toLowerCase());

      if (!lang) {
        fail(`${where}: the language “${translation.lang}” isn’t in [Languages] or the event.`);
      }

      return { ...translation, lang: lang! };
    });

    const missing = required.filter((code) => !translations.some((t) => t.lang.toLowerCase() === code.toLowerCase()));

    if (missing.length > 0) {
      fail(`${where}: missing the translation${missing.length === 1 ? '' : 's'} for ${missing.join(', ')}.`);
    }

    return { ...question, translations };
  });
}

// What an export writes, read from the database.
export interface EventFileData {
  event?: { name: string };
  languages?: LanguageDefinition[];
  teams?: { name: string; language: string }[];
  questions?: (QuestionImport & { number: number })[];
  // Written among the questions (#25).
  slides?: RunSlide[];
  permissions?: { email: string; role: Role }[];
}

export function encodeEventFile(data: EventFileData, delimiter: Delimiter = ',') {
  const rows: string[][] = [[EVENT_FILE_MARKER, String(EVENT_FILE_VERSION)]];
  const section = (name: SectionName, header: string[], body: string[][]) => {
    rows.push([], [`[${SECTION_TITLES[name]}]`], header, ...body);
  };

  if (data.event) {
    section('event', ['Field', 'Value'], [['Name', data.event.name]]);
  }

  if (data.languages) {
    section(
      'languages',
      ['Code', 'Name', 'Color'],
      data.languages.map((l) => [l.code, l.name, l.color ?? ''])
    );
  }

  if (data.teams) {
    section(
      'teams',
      ['Name', 'Language'],
      data.teams.map((t) => [t.name, t.language])
    );
  }

  if (data.questions) {
    section(
      'questions',
      QUESTION_HEADERS,
      interleave(data.questions, data.slides ?? []).flatMap(({ question: q, slide }) =>
        slide
          ? [
              [
                `S${slide.number}`,
                SLIDE_TYPE_LABELS[slide.type],
                '',
                slide.type === 'pause' ? formatDuration(slide.seconds) : '',
                '',
                '',
                slide.content,
                '',
                ''
              ]
            ]
          : q!.translations.map((t) => [
              String(q.number),
              TYPE_LABELS[q.type],
              String(q.maxPoints),
              String(q.seconds),
              q.type === 'TF' ? (q.answer ? 'True' : 'False') : '',
              t.lang,
              t.prompt,
              q.type === 'TF' ? '' : (t.answer ?? ''),
              t.clarification ?? ''
            ])
      )
    );
  }

  if (data.permissions) {
    section(
      'permissions',
      ['Email', 'Role'],
      data.permissions.map((p) => [p.email, p.role])
    );
  }

  return `${encodeDelimited(rows, delimiter)}\n`;
}

// Converts an event name to a safe filename.
export function toSafeFilename(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}
