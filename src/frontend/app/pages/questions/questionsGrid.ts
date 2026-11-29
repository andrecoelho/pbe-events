// The questions table (#66) as a grid: one row per question and language, with the question's own fields
// spanning its language rows. Copying turns a selection into tab-separated rows a spreadsheet understands, and
// pasting turns such rows back into changes. Pure functions, so the table component only renders and saves.

import type { QuestionType } from '@/types';

export const COLUMNS = ['number', 'type', 'maxPoints', 'seconds', 'trueFalse', 'language', 'prompt', 'answer'] as const;
export type Column = (typeof COLUMNS)[number];

// Columns 0–4 belong to the question and span its language rows; 5–7 belong to one language.
export const QUESTION_COLUMNS = 5;
export const isQuestionColumn = (column: number) => column < QUESTION_COLUMNS;

export const HEADERS: Record<Column, string> = {
  number: '#',
  type: 'Type',
  maxPoints: 'Points',
  seconds: 'Seconds',
  trueFalse: 'True/False',
  language: 'Language',
  prompt: 'Prompt',
  answer: 'Answer'
};

export const TYPE_LABELS: Record<QuestionType, string> = { P: 'Points', TF: 'True/False', FB: 'Fill in the blank' };

export interface GridTranslation {
  prompt: string;
  answer: string;
  clarification?: string | null;
}

export interface GridQuestion {
  number: number;
  type: QuestionType;
  maxPoints: number;
  seconds: number;
  trueFalseAnswer: boolean | null;
  translations: Record<string, GridTranslation | undefined>;
}

// What a cell shows. A True/False question's Answer column holds its clarification: its answer is the same in
// every language, so it lives in the True/False column.
export function cellText(question: GridQuestion, column: Column, language: string) {
  const translation = question.translations[language];

  switch (column) {
    case 'number':
      return String(question.number);
    case 'type':
      return TYPE_LABELS[question.type];
    case 'maxPoints':
      return String(question.maxPoints);
    case 'seconds':
      return String(question.seconds);
    case 'trueFalse':
      return question.type === 'TF' ? (question.trueFalseAnswer ? 'True' : 'False') : '';
    case 'language':
      return language.toUpperCase();
    case 'prompt':
      return translation?.prompt ?? '';
    case 'answer':
      return (question.type === 'TF' ? translation?.clarification : translation?.answer) ?? '';
  }
}

const letters = (value: string) => value.toLowerCase().replace(/[^a-z]/g, '');

// Accepts the codes and the labels, in any case: "TF", "True/False", "fill in the blank", and the old PG/PS.
export function parseType(value: string): QuestionType | null {
  const key = letters(value);

  if (['p', 'pg', 'ps', 'point', 'points'].includes(key)) {
    return 'P';
  }

  if (['tf', 'truefalse'].includes(key)) {
    return 'TF';
  }

  if (['fb', 'fillintheblank', 'fillintheblanks', 'fillinblank'].includes(key)) {
    return 'FB';
  }

  return null;
}

export function parseTrueFalse(value: string): boolean | null {
  const key = letters(value) || value.trim();

  if (['true', 't', 'yes', 'y', '1'].includes(key)) {
    return true;
  }

  if (['false', 'f', 'no', 'n', '0'].includes(key)) {
    return false;
  }

  return null;
}

export function parsePositive(value: string): number | null {
  const number = Number(value.trim());

  return value.trim() !== '' && Number.isFinite(number) && number > 0 ? number : null;
}

// Tab-separated values as spreadsheets write them: a field holding a tab, a line break or a quote is quoted,
// with its quotes doubled.
export function encodeTsv(rows: string[][]) {
  const field = (value: string) => (/[\t\n\r"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

  return rows.map((row) => row.map(field).join('\t')).join('\n');
}

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;

  const source = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');

  while (i < source.length) {
    const char = source[i];

    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }

      if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === '\t') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }

    i++;
  }

  row.push(field);
  rows.push(row);

  return rows;
}

// A pasted block is spread out when it has more than one cell; one value is an ordinary paste into the cell.
export const isBlock = (text: string) => /[\t\n]/.test(text.replace(/\r?\n$/, ''));

export interface Rect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

// The selected cells as rows. Rows are languages, with the question's fields repeated on each; a selection of
// only question columns is one row per question, so pasting it back fills one question per row.
export function copyRows(questions: GridQuestion[], languages: string[], rect: Rect): string[][] {
  const n = languages.length;
  const columns = COLUMNS.slice(rect.c0, rect.c1 + 1);

  if (isQuestionColumn(rect.c1)) {
    const first = Math.floor(rect.r0 / n);
    const last = Math.floor(rect.r1 / n);

    return questions
      .slice(first, last + 1)
      .map((question) => columns.map((column) => cellText(question, column, languages[0] ?? '')));
  }

  const rows: string[][] = [];

  for (let r = rect.r0; r <= rect.r1; r++) {
    const question = questions[Math.floor(r / n)];
    const language = languages[r % n];

    if (question && language) {
      rows.push(columns.map((column) => cellText(question, column, language)));
    }
  }

  return rows;
}

// Every question, with a header row: what "Copy all" puts on the clipboard.
export function copyAllRows(questions: GridQuestion[], languages: string[]) {
  const rect = { r0: 0, r1: questions.length * languages.length - 1, c0: 0, c1: COLUMNS.length - 1 };

  return [COLUMNS.map((column) => HEADERS[column]), ...copyRows(questions, languages, rect)];
}

export interface QuestionChanges {
  type?: QuestionType;
  maxPoints?: number;
  seconds?: number;
  trueFalseAnswer?: boolean;
}

export interface TranslationChanges {
  prompt?: string;
  answer?: string;
  clarification?: string;
}

export interface PastedQuestion {
  // Position in the table; past the last question means a new one.
  index: number;
  changes: QuestionChanges;
  translations: Record<string, TranslationChanges>;
}

export interface PastePlan {
  questions: PastedQuestion[];
  newQuestions: number;
  warnings: string[];
}

// One pasted value aimed at a cell. `language` is null for the question's own columns.
interface Target {
  index: number;
  column: Column;
  language: string | null;
  value: string;
}

// Maps a header cell to a column: "Prompt", "Points", and the per-language "Prompt (ES)" of a sheet with a column
// per language.
function headerColumn(cell: string, languages: string[]): { column: Column; language: string | null } | null {
  const text = cell.trim().toLowerCase();
  const perLanguage = text.match(/^(prompt|answer|clarification)\s*\(\s*([a-z-]+)\s*\)$/);

  if (perLanguage) {
    const language = languages.find((code) => code.toLowerCase() === perLanguage[2]);

    return { column: perLanguage[1] === 'prompt' ? 'prompt' : 'answer', language: language ?? `?${perLanguage[2]}` };
  }

  const names: Record<string, Column> = {
    '#': 'number',
    number: 'number',
    type: 'type',
    points: 'maxPoints',
    pts: 'maxPoints',
    'max points': 'maxPoints',
    seconds: 'seconds',
    sec: 'seconds',
    'true/false': 'trueFalse',
    't/f': 'trueFalse',
    language: 'language',
    lang: 'language',
    prompt: 'prompt',
    answer: 'answer',
    'answer / clarification': 'answer',
    clarification: 'answer'
  };

  const column = names[text];

  return column ? { column, language: null } : null;
}

function headerColumns(row: string[], languages: string[]) {
  const filled = row.filter((cell) => cell.trim() !== '');
  const columns = row.map((cell) => headerColumn(cell, languages));

  return filled.length >= 2 && row.every((cell, i) => cell.trim() === '' || columns[i]) ? columns : null;
}

// Where each pasted value goes when the block has a header row: columns by name, rows by their # and language
// columns (or, for a sheet with a column per language, one row per question).
function targetsFromHeader(
  rows: string[][],
  header: ({ column: Column; language: string | null } | null)[],
  startIndex: number,
  existing: number,
  languages: string[],
  warnings: string[]
): Target[] {
  const targets: Target[] = [];
  const numberAt = header.findIndex((h) => h?.column === 'number');
  const languageAt = header.findIndex((h) => h?.column === 'language');
  const wide = header.some((h) => h?.language);
  const unknown = header.filter((h) => h?.language?.startsWith('?')).map((h) => h!.language!.slice(1));

  if (unknown.length > 0) {
    warnings.push(`Columns for ${unknown.join(', ')} weren’t pasted: the event has no such language.`);
  }

  // Numbers past the last question become new questions, in the order they first appear.
  const newIndexes = new Map<number, number>();
  let index = startIndex - 1;
  let seen = new Set<string>();

  rows.forEach((row) => {
    const number = numberAt >= 0 ? parsePositive(row[numberAt] ?? '') : null;
    const rowLanguage =
      languageAt >= 0 ? languages.find((code) => code.toLowerCase() === row[languageAt]?.trim().toLowerCase()) : null;

    if (number !== null && Number.isInteger(number)) {
      if (number <= existing) {
        index = number - 1;
      } else {
        index = newIndexes.get(number) ?? existing + newIndexes.size;
        newIndexes.set(number, index);
      }
    } else if (wide || languageAt < 0 || index < startIndex || !rowLanguage || seen.has(rowLanguage)) {
      // No #: a row starts the next question unless it's another language of the current one.
      index++;
      seen = new Set();
    }

    if (rowLanguage) {
      seen.add(rowLanguage);
    } else if (languageAt >= 0 && !wide) {
      warnings.push(`A row’s language “${row[languageAt] ?? ''}” isn’t one of the event’s, so it wasn’t pasted.`);
      return;
    }

    row.forEach((value, i) => {
      const h = header[i];

      if (!h || h.column === 'number' || h.column === 'language' || h.language?.startsWith('?')) {
        return;
      }

      const language = isQuestionColumn(COLUMNS.indexOf(h.column))
        ? null
        : (h.language ?? rowLanguage ?? languages[0] ?? null);

      targets.push({ index, column: h.column, language, value });
    });
  });

  return targets;
}

// Where each pasted value goes when the block has no header: it spreads right and down from the cell it was
// pasted into. A block of only question columns fills one question per row; anything else fills language rows.
function targetsFromPosition(
  rows: string[][],
  anchor: { row: number; column: number },
  languages: string[],
  warnings: string[]
): Target[] {
  const n = languages.length;
  const width = Math.max(...rows.map((row) => row.length));
  const overflow = anchor.column + width - COLUMNS.length;

  if (overflow > 0) {
    warnings.push(
      `${overflow} ${overflow === 1 ? 'column' : 'columns'} past Answer ${overflow === 1 ? 'wasn’t' : 'weren’t'} pasted.`
    );
  }

  const byQuestion = isQuestionColumn(anchor.column + width - 1);
  const targets: Target[] = [];

  rows.forEach((row, i) => {
    const visualRow = byQuestion ? (Math.floor(anchor.row / n) + i) * n : anchor.row + i;
    const index = Math.floor(visualRow / n);
    const language = languages[visualRow % n] ?? null;

    row.forEach((value, j) => {
      const column = COLUMNS[anchor.column + j];

      if (column && column !== 'number' && column !== 'language') {
        targets.push({ index, column, language: isQuestionColumn(anchor.column + j) ? null : language, value });
      }
    });
  });

  return targets;
}

// Turns pasted text into the changes to save. `anchor` is the cell it was pasted into: its row counts language
// rows (question index × languages + language index) and its column indexes COLUMNS.
export function planPaste(
  text: string,
  anchor: { row: number; column: number },
  questions: GridQuestion[],
  languages: string[]
): PastePlan {
  const warnings: string[] = [];
  const rows = parseTsv(text);
  const header = headerColumns(rows[0] ?? [], languages);
  const startIndex = Math.floor(anchor.row / Math.max(1, languages.length));

  const targets = header
    ? targetsFromHeader(rows.slice(1), header, startIndex, questions.length, languages, warnings)
    : targetsFromPosition(rows, anchor, languages, warnings);

  const planned = new Map<number, PastedQuestion>();
  const questionValues = new Map<string, string>();
  const plan = (index: number) => {
    let entry = planned.get(index);

    if (!entry) {
      entry = { index, changes: {}, translations: {} };
      planned.set(index, entry);
    }

    return entry;
  };

  // The question's own fields first: the type decides what the other columns mean.
  for (const target of targets.filter((t) => t.language === null)) {
    const key = `${target.index}:${target.column}`;
    const earlier = questionValues.get(key);

    if (earlier !== undefined) {
      if (earlier.trim() !== target.value.trim()) {
        warnings.push(`Question ${target.index + 1}’s rows disagree on ${HEADERS[target.column]}: kept “${earlier}”.`);
      }

      continue;
    }

    questionValues.set(key, target.value);

    const entry = plan(target.index);
    const value = target.value.trim();

    if (value === '') {
      continue;
    }

    if (target.column === 'type') {
      const type = parseType(value);

      if (type) {
        entry.changes.type = type;
      } else {
        warnings.push(`Question ${target.index + 1}: “${value}” isn’t a type (Points, True/False, Fill in the blank).`);
      }
    } else if (target.column === 'maxPoints' || target.column === 'seconds') {
      const number = parsePositive(value);

      if (number === null) {
        warnings.push(`Question ${target.index + 1}: ${HEADERS[target.column]} must be a positive number.`);
      } else {
        entry.changes[target.column] = number;
      }
    }
  }

  const typeOf = (index: number) => planned.get(index)?.changes.type ?? questions[index]?.type ?? 'P';

  for (const target of targets) {
    const entry = plan(target.index);
    const type = typeOf(target.index);

    if (target.column === 'maxPoints' && type === 'FB') {
      delete entry.changes.maxPoints; // Fill in the blank is worth its blanks (#63).
    }

    if (target.column === 'trueFalse' && type === 'TF' && target.value.trim() !== '') {
      const answer = parseTrueFalse(target.value);

      if (answer === null) {
        warnings.push(`Question ${target.index + 1}: True/False must be True or False.`);
      } else {
        entry.changes.trueFalseAnswer = answer;
      }
    }

    if (target.language && (target.column === 'prompt' || target.column === 'answer')) {
      const translation = (entry.translations[target.language] ??= {});
      const field = target.column === 'answer' && type === 'TF' ? 'clarification' : target.column;

      translation[field] = target.value.trim();
    }
  }

  // Values that are already there aren't changes: pasting copied rows back saves nothing.
  for (const entry of planned.values()) {
    const question = questions[entry.index];

    if (!question) {
      continue;
    }

    for (const field of Object.keys(entry.changes) as (keyof QuestionChanges)[]) {
      if (entry.changes[field] === question[field]) {
        delete entry.changes[field];
      }
    }

    for (const [language, updates] of Object.entries(entry.translations)) {
      const current = question.translations[language];

      for (const field of Object.keys(updates) as (keyof TranslationChanges)[]) {
        if (updates[field] === (current?.[field] ?? '')) {
          delete updates[field];
        }
      }

      if (Object.keys(updates).length === 0) {
        delete entry.translations[language];
      }
    }
  }

  const result = [...planned.values()]
    .filter((entry) => Object.keys(entry.changes).length > 0 || Object.keys(entry.translations).length > 0)
    .sort((a, b) => a.index - b.index);

  return {
    questions: result,
    newQuestions: result.filter((entry) => entry.index >= questions.length).length,
    warnings: [...new Set(warnings)]
  };
}
