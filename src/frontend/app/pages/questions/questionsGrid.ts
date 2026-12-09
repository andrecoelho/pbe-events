// The questions table (#66) as a grid: one row per question and language, with the question's own fields
// spanning its language rows. Copying turns a selection into tab-separated rows a spreadsheet understands, and
// pasting turns such rows back into changes. Pure functions, so the table component only renders and saves.

import { parseTsv } from '@/delimited';
import { MAX_PAUSE_SECONDS, type QuestionType, type SlideType } from '@/types';

export { encodeTsv, parseTsv } from '@/delimited';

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
  kind?: undefined;
  number: number;
  type: QuestionType;
  maxPoints: number;
  seconds: number;
  trueFalseAnswer: boolean | null;
  translations: Record<string, GridTranslation | undefined>;
}

// A slide among the questions (#25): one row, its text across Language, Prompt and Answer.
export interface GridSlide {
  kind: 'slide';
  number: number;
  type: SlideType;
  content: string;
  seconds: number;
}

// The table's rows in order: each question takes one row per language, each slide one.
export type GridItem = GridQuestion | GridSlide;

export const isSlide = (item: GridItem | undefined): item is GridSlide => item?.kind === 'slide';

export const itemRows = (item: GridItem, languageCount: number) => (isSlide(item) ? 1 : Math.max(1, languageCount));

// The first row of each item.
export function rowStarts(items: readonly GridItem[], languageCount: number) {
  let row = 0;

  return items.map((item) => {
    const start = row;
    row += itemRows(item, languageCount);
    return start;
  });
}

// What a slide's cell shows: "S2" in #, a pause slide's countdown as m:ss, its text in Prompt.
export function slideCellText(slide: GridSlide, column: Column) {
  switch (column) {
    case 'number':
      return `S${slide.number}`;
    case 'type':
      return SLIDE_TYPE_LABELS[slide.type];
    case 'seconds':
      return slide.type === 'pause' ? formatDuration(slide.seconds) : '';
    case 'prompt':
      return slide.content;
    default:
      return '';
  }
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

// Slides among the questions (#25).
export const SLIDE_TYPE_LABELS: Record<SlideType, string> = { slide: 'Slide', pause: 'Pause' };

export function parseSlideType(value: string): SlideType | null {
  const key = letters(value);

  if (['s', 'slide'].includes(key)) {
    return 'slide';
  }

  if (['pause', 'pauseslide', 'break'].includes(key)) {
    return 'pause';
  }

  return null;
}

// A pause slide's countdown as m:ss (empty for none).
export function formatDuration(seconds: number) {
  return seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
}

// A countdown typed as m:ss, minutes and seconds both optional (`5:`, `:30`), or plain seconds; empty is 0.
// Null when it isn't one.
export function parseDuration(value: string): number | null {
  const text = value.trim();
  const match = /^(\d*)(?::(\d*))?$/.exec(text);

  if (!match) {
    return null;
  }

  const [, minutes = '', seconds] = match;

  return seconds === undefined ? Number(minutes || 0) : Number(minutes || 0) * 60 + Number(seconds || 0);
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

// "s3" (or "S3") typed in a question's or slide's #: take the place of slide 3.
export const isSlideReference = (value: string) => /^s\s*\d+$/i.test(value.trim());

// A pasted block is spread out when it has more than one cell; one value is an ordinary paste into the cell.
export const isBlock = (text: string) => /[\t\n]/.test(text.replace(/\r?\n$/, ''));

export interface Rect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

// The selected cells as rows. Rows are languages, with the question's fields repeated on each; a selection of
// only question columns is one row per question, so pasting it back fills one question per row. A slide is one row.
export function copyRows(items: GridItem[], languages: string[], rect: Rect): string[][] {
  const n = languages.length;
  const columns = COLUMNS.slice(rect.c0, rect.c1 + 1);
  const starts = rowStarts(items, n);
  const rows: string[][] = [];

  items.forEach((item, index) => {
    const start = starts[index]!;

    if (start + itemRows(item, n) - 1 < rect.r0 || start > rect.r1) {
      return;
    }

    if (isSlide(item)) {
      rows.push(columns.map((column) => slideCellText(item, column)));
    } else if (isQuestionColumn(rect.c1)) {
      rows.push(columns.map((column) => cellText(item, column, languages[0] ?? '')));
    } else {
      languages.forEach((language, l) => {
        if (start + l >= rect.r0 && start + l <= rect.r1) {
          rows.push(columns.map((column) => cellText(item, column, language)));
        }
      });
    }
  });

  return rows;
}

// Every question and slide, with a header row: what "Copy all" puts on the clipboard.
export function copyAllRows(items: GridItem[], languages: string[]) {
  const rect = { r0: 0, r1: Number.MAX_SAFE_INTEGER, c0: 0, c1: COLUMNS.length - 1 };

  return [COLUMNS.map((column) => HEADERS[column]), ...copyRows(items, languages, rect)];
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
  // Position in the table (among questions and slides); past the last row means a new one.
  index: number;
  changes: QuestionChanges;
  translations: Record<string, TranslationChanges>;
}

export interface SlideChanges {
  type?: SlideType;
  content?: string;
  seconds?: number;
}

export interface PastedSlide {
  index: number;
  changes: SlideChanges;
}

export interface PastePlan {
  questions: PastedQuestion[];
  newQuestions: number;
  // Slides (#25): pasted rows of type Slide or Pause.
  slides: PastedSlide[];
  newSlides: number;
  warnings: string[];
}

// One pasted value aimed at a cell. `language` is null for the question's own columns (and for slides).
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
// columns (or, for a sheet with a column per language, one row per question). A # of S2 is slide 2; a row of type
// Slide or Pause is a slide of its own.
function targetsFromHeader(
  rows: string[][],
  header: ({ column: Column; language: string | null } | null)[],
  startIndex: number,
  items: GridItem[],
  languages: string[],
  warnings: string[]
): { targets: Target[]; newSlides: Set<number> } {
  const targets: Target[] = [];
  const newSlides = new Set<number>();
  const numberAt = header.findIndex((h) => h?.column === 'number');
  const languageAt = header.findIndex((h) => h?.column === 'language');
  const typeAt = header.findIndex((h) => h?.column === 'type');
  const wide = header.some((h) => h?.language);
  const unknown = header.filter((h) => h?.language?.startsWith('?')).map((h) => h!.language!.slice(1));
  const questionIndexes = items.flatMap((item, index) => (isSlide(item) ? [] : [index]));
  const slideIndexes = items.flatMap((item, index) => (isSlide(item) ? [index] : []));
  const slideAt = (index: number) => isSlide(items[index]) || newSlides.has(index);

  if (unknown.length > 0) {
    warnings.push(`Columns for ${unknown.join(', ')} weren’t pasted: the event has no such language.`);
  }

  // Numbers past the last question become new questions, in the order they first appear.
  const newIndexes = new Map<number, number>();
  let next = items.length;
  let index = startIndex - 1;
  let seen = new Set<string>();

  rows.forEach((row) => {
    const numberText = numberAt >= 0 ? (row[numberAt] ?? '').trim() : '';
    const slideNumber = /^s(\d+)$/i.exec(numberText);
    const number = parsePositive(numberText);
    const rowIsSlide = typeAt >= 0 && parseSlideType(row[typeAt] ?? '') !== null;
    const rowLanguage =
      languageAt >= 0 ? languages.find((code) => code.toLowerCase() === row[languageAt]?.trim().toLowerCase()) : null;

    if (slideNumber && slideIndexes[Number(slideNumber[1]) - 1] !== undefined) {
      index = slideIndexes[Number(slideNumber[1]) - 1]!;
    } else if (!slideNumber && !rowIsSlide && number !== null && Number.isInteger(number)) {
      if (questionIndexes[number - 1] !== undefined) {
        index = questionIndexes[number - 1]!;
      } else {
        index = newIndexes.get(number) ?? next++;
        newIndexes.set(number, index);
      }
    } else if (
      rowIsSlide ||
      slideAt(index) ||
      wide ||
      languageAt < 0 ||
      index < startIndex ||
      !rowLanguage ||
      seen.has(rowLanguage)
    ) {
      // No #: a row starts the next question unless it's another language of the current one; a slide is one row.
      index = index + 1 < items.length ? index + 1 : next++;
      seen = new Set();
    }

    if (rowIsSlide && index >= items.length) {
      newSlides.add(index);
    }

    if (slideAt(index)) {
      // A slide's text is in Prompt (or any language's column).
      row.forEach((value, i) => {
        const h = header[i];

        if (h && ['type', 'seconds', 'prompt'].includes(h.column) && !h.language?.startsWith('?')) {
          targets.push({ index, column: h.column, language: null, value });
        }
      });

      return;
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

  return { targets, newSlides };
}

// The item and language at a row of the table; rows past the end are new questions.
function itemAt(items: GridItem[], languages: string[], row: number) {
  const n = Math.max(1, languages.length);
  const starts = rowStarts(items, languages.length);
  const total = items.reduce((sum, item) => sum + itemRows(item, languages.length), 0);

  if (row >= total) {
    return { index: items.length + Math.floor((row - total) / n), language: languages[(row - total) % n] ?? null };
  }

  const index = starts.findLastIndex((start) => start <= row);

  return {
    index,
    language: isSlide(items[index]) ? null : (languages[row - starts[index]!] ?? null)
  };
}

// Where each pasted value goes when the block has no header: it spreads right and down from the cell it was
// pasted into. A block of only question columns fills one question (or slide) per row; anything else fills rows.
function targetsFromPosition(
  rows: string[][],
  anchor: { row: number; column: number },
  items: GridItem[],
  languages: string[],
  warnings: string[]
): Target[] {
  const width = Math.max(...rows.map((row) => row.length));
  const overflow = anchor.column + width - COLUMNS.length;

  if (overflow > 0) {
    warnings.push(
      `${overflow} ${overflow === 1 ? 'column' : 'columns'} past Answer ${overflow === 1 ? 'wasn’t' : 'weren’t'} pasted.`
    );
  }

  const byQuestion = isQuestionColumn(anchor.column + width - 1);
  const first = itemAt(items, languages, anchor.row);
  const targets: Target[] = [];

  rows.forEach((row, i) => {
    const { index, language } = byQuestion
      ? { index: first.index + i, language: null }
      : itemAt(items, languages, anchor.row + i);

    row.forEach((value, j) => {
      const column = COLUMNS[anchor.column + j];

      if (!column || column === 'number' || column === 'language') {
        return;
      }

      if (isSlide(items[index])) {
        // A slide's text spans Language, Prompt and Answer.
        const slideColumn = column === 'answer' ? null : column;

        if (slideColumn && ['type', 'seconds', 'prompt'].includes(slideColumn)) {
          targets.push({ index, column: slideColumn, language: null, value });
        }

        return;
      }

      targets.push({ index, column, language: isQuestionColumn(anchor.column + j) ? null : language, value });
    });
  });

  return targets;
}

// Turns pasted text into the changes to save. `anchor` is the cell it was pasted into: its row counts the table's
// rows (one per question and language, one per slide) and its column indexes COLUMNS.
export function planPaste(
  text: string,
  anchor: { row: number; column: number },
  items: GridItem[],
  languages: string[]
): PastePlan {
  const warnings: string[] = [];
  const rows = parseTsv(text);
  const header = headerColumns(rows[0] ?? [], languages);
  const startIndex = itemAt(items, languages, anchor.row).index;

  const { targets, newSlides } = header
    ? targetsFromHeader(rows.slice(1), header, startIndex, items, languages, warnings)
    : { targets: targetsFromPosition(rows, anchor, items, languages, warnings), newSlides: new Set<number>() };
  const slideAt = (index: number) => isSlide(items[index]) || newSlides.has(index);

  const planned = new Map<number, PastedQuestion>();
  const plannedSlides = new Map<number, PastedSlide>();
  const questionValues = new Map<string, string>();
  const plan = (index: number) => {
    let entry = planned.get(index);

    if (!entry) {
      entry = { index, changes: {}, translations: {} };
      planned.set(index, entry);
    }

    return entry;
  };

  // Slides (#25): their type (Slide or Pause), countdown and text.
  for (const target of targets.filter((t) => slideAt(t.index))) {
    const entry = plannedSlides.get(target.index) ?? { index: target.index, changes: {} };
    const value = target.value.trim();
    const name = isSlide(items[target.index]) ? `Slide ${items[target.index]!.number}` : 'A new slide';

    plannedSlides.set(target.index, entry);

    if (target.column === 'type' && value) {
      const type = parseSlideType(value);

      if (type) {
        entry.changes.type = type;
      } else {
        warnings.push(`${name} can’t become a question: “${value}” wasn’t pasted.`);
      }
    } else if (target.column === 'seconds' && value) {
      const seconds = parseDuration(value);

      if (seconds === null || seconds > MAX_PAUSE_SECONDS) {
        warnings.push(`${name}: “${value}” isn’t a countdown (m:ss, up to 99:59).`);
      } else {
        entry.changes.seconds = seconds;
      }
    } else if (target.column === 'prompt' && value) {
      entry.changes.content = value;
    }
  }

  const questionTargets = targets.filter((t) => !slideAt(t.index));

  // The question's own fields first: the type decides what the other columns mean.
  for (const target of questionTargets.filter((t) => t.language === null)) {
    const key = `${target.index}:${target.column}`;
    const earlier = questionValues.get(key);
    const name = `Question ${questionNumber(items, target.index)}`;

    if (earlier !== undefined) {
      if (earlier.trim() !== target.value.trim()) {
        warnings.push(`${name}’s rows disagree on ${HEADERS[target.column]}: kept “${earlier}”.`);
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
      } else if (parseSlideType(value)) {
        warnings.push(`${name} can’t become a slide: “${value}” wasn’t pasted.`);
      } else {
        warnings.push(`${name}: “${value}” isn’t a type (Points, True/False, Fill in the blank).`);
      }
    } else if (target.column === 'maxPoints' || target.column === 'seconds') {
      const number = parsePositive(value);

      if (number === null) {
        warnings.push(`${name}: ${HEADERS[target.column]} must be a positive number.`);
      } else {
        entry.changes[target.column] = number;
      }
    }
  }

  const typeOf = (index: number) => {
    const item = items[index];

    return planned.get(index)?.changes.type ?? (item && !isSlide(item) ? item.type : 'P');
  };

  for (const target of questionTargets) {
    const entry = plan(target.index);
    const type = typeOf(target.index);

    if (target.column === 'maxPoints' && type === 'FB') {
      delete entry.changes.maxPoints; // Fill in the blank is worth its blanks (#63).
    }

    if (target.column === 'trueFalse' && type === 'TF' && target.value.trim() !== '') {
      const answer = parseTrueFalse(target.value);

      if (answer === null) {
        warnings.push(`Question ${questionNumber(items, target.index)}: True/False must be True or False.`);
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
    const question = items[entry.index];

    if (!question || isSlide(question)) {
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

  for (const entry of plannedSlides.values()) {
    const slide = items[entry.index];

    if (isSlide(slide)) {
      for (const field of Object.keys(entry.changes) as (keyof SlideChanges)[]) {
        if (entry.changes[field] === slide[field]) {
          delete entry.changes[field];
        }
      }
    }
  }

  const result = [...planned.values()]
    .filter((entry) => Object.keys(entry.changes).length > 0 || Object.keys(entry.translations).length > 0)
    .sort((a, b) => a.index - b.index);
  const slides = [...plannedSlides.values()]
    .filter((entry) => (entry.index >= items.length ? !!entry.changes.content : Object.keys(entry.changes).length > 0))
    .sort((a, b) => a.index - b.index);

  for (const entry of plannedSlides.values()) {
    if (entry.index >= items.length && !entry.changes.content) {
      warnings.push('A new slide without text wasn’t added.');
    }
  }

  return {
    questions: result,
    newQuestions: result.filter((entry) => entry.index >= items.length).length,
    slides,
    newSlides: slides.filter((entry) => entry.index >= items.length).length,
    warnings: [...new Set(warnings)]
  };
}

// The question number of the item at `index`: its own, or (for a new one) the next after the questions before it.
function questionNumber(items: GridItem[], index: number) {
  const item = items[index];

  if (item && !isSlide(item)) {
    return item.number;
  }

  return items.slice(0, index).filter((i) => !isSlide(i)).length + 1;
}
