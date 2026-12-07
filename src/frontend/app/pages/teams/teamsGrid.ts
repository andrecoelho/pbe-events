// The teams table (#67) as a grid, like the questions table (#66): copying turns a selection into tab-separated
// rows a spreadsheet understands, and pasting turns such rows back into changes and new teams. Pure functions,
// so the table component only renders and saves.

import { parseTsv } from '@/frontend/app/pages/questions/questionsGrid';
import { formatJoinCode } from '@/joinCode';

export const COLUMNS = ['number', 'name', 'language', 'joinCode'] as const;
export type Column = (typeof COLUMNS)[number];

export const HEADERS: Record<Column, string> = {
  number: '#',
  name: 'Name',
  language: 'Language',
  joinCode: 'Join code'
};

// What a pasted header row may call each column.
const HEADER_NAMES: Record<string, Column> = {
  '#': 'number',
  number: 'number',
  name: 'name',
  team: 'name',
  'team name': 'name',
  language: 'language',
  'join code': 'joinCode',
  code: 'joinCode'
};

// The # cell takes a new number for the team (#105), except while the run locks team numbers.
export const isEditable = (column: Column, numbersLocked = false) =>
  column === 'name' || column === 'language' || (column === 'number' && !numbersLocked);

export interface GridLanguage {
  id: string;
  code: string;
  name: string;
}

export interface GridTeam {
  id: string;
  name: string;
  number: number;
  languageId: string | null;
  joinCode: string;
}

export interface Rect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export function cellText(team: GridTeam, column: Column, languages: readonly GridLanguage[]) {
  switch (column) {
    case 'number':
      return String(team.number);
    case 'name':
      return team.name;
    case 'language':
      return languages.find((language) => language.id === team.languageId)?.name ?? '';
    case 'joinCode':
      return formatJoinCode(team.joinCode);
  }
}

// A language by its name or code, ignoring case: "Spanish", "es", "ES".
export function parseLanguage(value: string, languages: readonly GridLanguage[]) {
  const wanted = value.trim().toLowerCase();

  return (
    languages.find((language) => language.name.toLowerCase() === wanted || language.code.toLowerCase() === wanted) ??
    null
  );
}

export function copyRows(teams: GridTeam[], languages: readonly GridLanguage[], rect: Rect): string[][] {
  return teams
    .slice(rect.r0, rect.r1 + 1)
    .map((team) => COLUMNS.slice(rect.c0, rect.c1 + 1).map((column) => cellText(team, column, languages)));
}

// Every team, with a header row: what "Copy all" puts on the clipboard.
export function copyAllRows(teams: GridTeam[], languages: readonly GridLanguage[]) {
  const rect = { r0: 0, r1: teams.length - 1, c0: 0, c1: COLUMNS.length - 1 };

  return [COLUMNS.map((column) => HEADERS[column]), ...copyRows(teams, languages, rect)];
}

export interface PastedTeam {
  // Position in the table; past the last team means a new one.
  index: number;
  // The team to change; none for a new team.
  id?: string;
  name?: string;
  languageId?: string;
}

export interface PastePlan {
  teams: PastedTeam[];
  newTeams: number;
  warnings: string[];
}

// The columns a pasted first row names, or null when it isn't a header row.
function headerColumns(row: string[]) {
  const columns = row.map((cell) => HEADER_NAMES[cell.trim().toLowerCase()] ?? (cell.trim() === '' ? null : undefined));

  if (columns.some((column) => column === undefined) || !columns.some((c) => c === 'name' || c === 'language')) {
    return null;
  }

  return columns as (Column | null)[];
}

// Turns pasted text into the teams to save. `anchor` is the cell it was pasted into: its row indexes the teams
// and its column indexes COLUMNS. A pasted header row (Name, Language, …) places the columns by name instead.
// New teams get the first language when the paste gives none.
export function planPaste(
  text: string,
  anchor: { row: number; column: number },
  teams: GridTeam[],
  languages: readonly GridLanguage[]
): PastePlan {
  const warnings: string[] = [];
  let rows = parseTsv(text);
  const header = headerColumns(rows[0] ?? []);

  if (header) {
    rows = rows.slice(1);
  }

  const columnsOf = (length: number) => header ?? Array.from({ length }, (_, j) => COLUMNS[anchor.column + j] ?? null);

  const planned: PastedTeam[] = [];
  let index = anchor.row;

  for (const row of rows) {
    const columns = columnsOf(row.length);
    const team = teams[index];
    const entry: PastedTeam = team ? { index, id: team.id } : { index };
    const at = team ? `Team ${team.number}` : `Row ${index + 1}`;

    if (row.every((cell) => cell.trim() === '') && !team) {
      continue; // A blank line past the last team adds nothing.
    }

    row.forEach((cell, j) => {
      const value = cell.trim();

      if (value === '') {
        return;
      }

      if (columns[j] === 'name') {
        entry.name = value;
      } else if (columns[j] === 'language') {
        const language = parseLanguage(value, languages);

        if (language) {
          entry.languageId = language.id;
        } else {
          warnings.push(`${at}: “${value}” isn’t one of the event’s languages.`);
        }
      }
    });

    if (!team) {
      if (!entry.name) {
        warnings.push(`${at}: a new team needs a name, so it wasn’t added.`);
        continue;
      }

      entry.languageId ??= languages[0]?.id;
    } else {
      if (entry.name === team.name) {
        delete entry.name;
      }

      if (entry.languageId === team.languageId) {
        delete entry.languageId;
      }
    }

    planned.push(entry);
    index++;
  }

  // Names must stay unique: a pasted name that another team would also have is left out.
  for (;;) {
    const finalNames = new Map<string, number>();
    const count = (name: string) => finalNames.set(name, (finalNames.get(name) ?? 0) + 1);

    teams.forEach((team, i) => count(planned.find((e) => e.index === i)?.name ?? team.name));
    planned.filter((entry) => !entry.id).forEach((entry) => count(entry.name!));

    const clash = planned.find((entry) => entry.name !== undefined && finalNames.get(entry.name)! > 1);

    if (!clash) {
      break;
    }

    warnings.push(
      `Two teams would be named “${clash.name}”, so ${clash.id ? 'that rename was skipped' : 'the new one wasn’t added'}.`
    );

    if (clash.id) {
      delete clash.name;
    } else {
      planned.splice(planned.indexOf(clash), 1);
    }
  }

  const result = planned.filter((entry) => !entry.id || entry.name !== undefined || entry.languageId !== undefined);

  return { teams: result, newTeams: result.filter((entry) => !entry.id).length, warnings: [...new Set(warnings)] };
}

// The name for a team added with the Add Team button or Tab past the last row: "Team 5", or the next free one.
export function nextTeamName(teams: GridTeam[]) {
  const names = new Set(teams.map((team) => team.name));
  let number = teams.length + 1;

  while (names.has(`Team ${number}`)) {
    number++;
  }

  return `Team ${number}`;
}
