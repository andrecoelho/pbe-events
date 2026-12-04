// Judge assignments (#28), shared by the server, the Permissions page and the Grade page. A judge's assignment has
// three dimensions, each empty for "all": questions (a question set, below), teams and languages. A judge grades an
// answer only when it matches all three; a language stands for every team answering in it, so it follows a team
// whose language changes. A judge with no assignment grades everything.
//
// A question set is a comma-separated list of terms, by question number:
//   15          one question
//   1-10        a range (an en dash works too)
//   2/5         every 5th question from 2 to the last: 2, 7, 12, …
//   10-40/5     every 5th from 10 to 40
//   odd, even   every odd or even question; "odd 1-20" within a range
// Single numbers and the ends of ranges must be questions that exist.

export type QuestionTerm =
  | { kind: 'single'; number: number }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'step'; from: number; to: number | null; step: number }
  | { kind: 'parity'; parity: 'odd' | 'even'; from: number | null; to: number | null };

export type QuestionSetResult = { ok: true; terms: QuestionTerm[] } | { ok: false; error: string };

const DASH = '\\s*[-–—]\\s*';
const NUMBER = '(\\d+)';
const RANGE_RE = new RegExp(`^${NUMBER}${DASH}${NUMBER}$`);
const STEP_RE = new RegExp(`^${NUMBER}(?:${DASH}${NUMBER})?\\s*/\\s*${NUMBER}$`);
const PARITY_RE = new RegExp(`^(odd|even)(?:\\s+${NUMBER}${DASH}${NUMBER})?$`, 'i');

function parseTerm(text: string): QuestionTerm | string {
  if (/^\d+$/.test(text)) {
    return { kind: 'single', number: Number(text) };
  }

  let match = RANGE_RE.exec(text);

  if (match) {
    const from = Number(match[1]);
    const to = Number(match[2]);

    return from <= to ? { kind: 'range', from, to } : `${from}–${to} runs backwards; write ${to}–${from}.`;
  }

  match = STEP_RE.exec(text);

  if (match) {
    const from = Number(match[1]);
    const to = match[2] === undefined ? null : Number(match[2]);
    const step = Number(match[3]);

    if (step < 1) {
      return `“${text}”: the step after / must be 1 or more.`;
    }

    if (to !== null && from > to) {
      return `${from}–${to} runs backwards; write ${to}–${from}.`;
    }

    return { kind: 'step', from, to, step };
  }

  match = PARITY_RE.exec(text);

  if (match) {
    const parity = match[1]!.toLowerCase() as 'odd' | 'even';
    const from = match[2] === undefined ? null : Number(match[2]);
    const to = match[3] === undefined ? null : Number(match[3]);

    if (from !== null && to !== null && from > to) {
      return `${from}–${to} runs backwards; write ${to}–${from}.`;
    }

    return { kind: 'parity', parity, from, to };
  }

  return `“${text}” isn’t a question, a range (1–10), a step (2/5) or odd/even.`;
}

function termMatches(term: QuestionTerm, n: number) {
  switch (term.kind) {
    case 'single':
      return n === term.number;
    case 'range':
      return n >= term.from && n <= term.to;
    case 'step':
      return n >= term.from && (term.to === null || n <= term.to) && (n - term.from) % term.step === 0;
    case 'parity':
      return (
        (term.from === null || n >= term.from) &&
        (term.to === null || n <= term.to) &&
        n % 2 === (term.parity === 'odd' ? 1 : 0)
      );
  }
}

// The numbers a term names that must be questions.
function termEnds(term: QuestionTerm): number[] {
  switch (term.kind) {
    case 'single':
      return [term.number];
    case 'range':
      return [term.from, term.to];
    case 'step':
      return term.to === null ? [term.from] : [term.from, term.to];
    case 'parity':
      return term.from === null || term.to === null ? [] : [term.from, term.to];
  }
}

// Reads a question set; with the event's question numbers, also checks that every number in it is a question and
// that each term matches one. Empty text is an empty set (all questions).
export function parseQuestionSet(text: string, questionNumbers?: readonly number[]): QuestionSetResult {
  const parts = text
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const terms: QuestionTerm[] = [];
  const existing = questionNumbers ? new Set(questionNumbers) : null;

  for (const part of parts) {
    const term = parseTerm(part);

    if (typeof term === 'string') {
      return { ok: false, error: term };
    }

    if (existing) {
      const missing = termEnds(term).find((n) => !existing.has(n));

      if (missing !== undefined) {
        return { ok: false, error: `There’s no question ${missing}.` };
      }

      if (![...existing].some((n) => termMatches(term, n))) {
        return { ok: false, error: `“${part}” matches no question.` };
      }
    }

    terms.push(term);
  }

  return { ok: true, terms };
}

function formatTerm(term: QuestionTerm) {
  const range = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`);

  switch (term.kind) {
    case 'single':
      return `${term.number}`;
    case 'range':
      return range(term.from, term.to);
    case 'step':
      return `${term.to === null ? term.from : range(term.from, term.to)}/${term.step}`;
    case 'parity':
      return term.from === null || term.to === null ? term.parity : `${term.parity} ${range(term.from, term.to)}`;
  }
}

// The way a question set is saved and shown: "1–10, 15, 2/5, odd 30–40".
export function formatQuestionSet(terms: readonly QuestionTerm[]) {
  return terms.map(formatTerm).join(', ');
}

// The event's question numbers a question set names, in order (every one for an empty set).
export function questionsInSet(terms: readonly QuestionTerm[], questionNumbers: readonly number[]): number[] {
  const sorted = [...questionNumbers].sort((a, b) => a - b);

  return terms.length === 0 ? sorted : sorted.filter((n) => terms.some((term) => termMatches(term, n)));
}

// Numbers as ranges of consecutive ones, in the order given: [1, 2, 3, 5] → [[1, 3], [5, 5]]. With `all` (the numbers
// that exist, sorted), runs bridge numbers that don't exist: with no question 4, [3, 5] is one run.
export function numberRuns(numbers: readonly number[], all?: readonly number[]): [number, number][] {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const position = all ? new Map(all.map((n, i) => [n, i])) : null;
  const runs: [number, number][] = [];

  for (const n of sorted) {
    const last = runs.at(-1);
    const next = position ? position.get(last?.[1] ?? NaN)! + 1 === position.get(n) : last?.[1] === n - 1;

    if (last && next) {
      last[1] = n;
    } else {
      runs.push([n, n]);
    }
  }

  return runs;
}

// "1–3, 5": numbers as ranges.
export function formatNumbers(numbers: readonly number[], all?: readonly number[]) {
  return numberRuns(numbers, all)
    .map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`))
    .join(', ');
}

// What the question picker writes for the questions picked: ranges and single questions, over the event's questions.
export function questionSetFromNumbers(numbers: readonly number[], questionNumbers: readonly number[]) {
  const sorted = [...questionNumbers].sort((a, b) => a - b);

  return formatNumbers(numbers, sorted);
}

// ---- Parts: what a judge grades ----

export type Assignment = { questions: string; teamIds: string[]; languageIds: string[] };

export const NO_ASSIGNMENT: Assignment = { questions: '', teamIds: [], languageIds: [] };

export function hasAssignment(assignment: Assignment | null | undefined) {
  return (
    !!assignment &&
    (assignment.questions.trim() !== '' || assignment.teamIds.length > 0 || assignment.languageIds.length > 0)
  );
}

export type PartQuestion = { id: string; number: number };
export type PartTeam = { id: string; number: number; languageId: string };

// A judge's part, resolved against the event: question ids and team ids, each null for "all".
export type Part = { questionIds: readonly string[] | null; teamIds: readonly string[] | null };

export function resolvePart(
  assignment: Assignment | null | undefined,
  questions: readonly PartQuestion[],
  teams: readonly PartTeam[]
): Part {
  if (!assignment || !hasAssignment(assignment)) {
    return { questionIds: null, teamIds: null };
  }

  const parsed = parseQuestionSet(assignment.questions);
  let questionIds: string[] | null = null;

  if (parsed.ok && parsed.terms.length > 0) {
    const numbers = new Set(
      questionsInSet(
        parsed.terms,
        questions.map((q) => q.number)
      )
    );

    questionIds = questions.filter((q) => numbers.has(q.number)).map((q) => q.id);
  }

  let teamIds: string[] | null = null;

  if (assignment.teamIds.length > 0 || assignment.languageIds.length > 0) {
    const picked = new Set(assignment.teamIds);
    const languages = new Set(assignment.languageIds);

    teamIds = teams
      .filter(
        (team) => (picked.size === 0 || picked.has(team.id)) && (languages.size === 0 || languages.has(team.languageId))
      )
      .map((team) => team.id);
  }

  return { questionIds, teamIds };
}

export function partHasQuestion(part: Part | null | undefined, questionId: string) {
  return !part?.questionIds || part.questionIds.includes(questionId);
}

export function partTeamIds(part: Part | null | undefined): ReadonlySet<string> | undefined {
  return part?.teamIds ? new Set(part.teamIds) : undefined;
}

// ---- Coverage gaps ----

export type GapLanguage = { id: string; name: string };

// Question × team combinations no judge's part covers, as lines like "Questions 31–40, teams 7–9: no judge" or
// "Question 12, French teams: no judge". None while any judge has no assignment (they grade everything) or there are
// no judges.
export function coverageGaps(
  parts: readonly Part[],
  questions: readonly PartQuestion[],
  teams: readonly PartTeam[],
  languages: readonly GapLanguage[]
): string[] {
  if (parts.length === 0 || parts.some((part) => part.questionIds === null && part.teamIds === null)) {
    return [];
  }

  const sortedQuestions = [...questions].sort((a, b) => a.number - b.number);
  const sortedTeams = [...teams].sort((a, b) => a.number - b.number);
  const sets = parts.map((part) => ({
    questions: part.questionIds ? new Set(part.questionIds) : null,
    teams: part.teamIds ? new Set(part.teamIds) : null
  }));
  // Runs of consecutive questions missing the same teams.
  const groups: { numbers: number[]; teamKey: string; teams: PartTeam[] }[] = [];

  for (const question of sortedQuestions) {
    const missing = sortedTeams.filter(
      (team) =>
        !sets.some(
          (set) => (!set.questions || set.questions.has(question.id)) && (!set.teams || set.teams.has(team.id))
        )
    );
    const teamKey = missing.map((team) => team.id).join(',');
    const last = groups.at(-1);

    if (missing.length === 0) {
      groups.push({ numbers: [], teamKey: '', teams: [] });
    } else if (last && last.teamKey === teamKey) {
      last.numbers.push(question.number);
    } else {
      groups.push({ numbers: [question.number], teamKey, teams: missing });
    }
  }

  const allNumbers = sortedQuestions.map((q) => q.number);

  return groups
    .filter((group) => group.numbers.length > 0)
    .map((group) => {
      const questionText = `${group.numbers.length === 1 ? 'Question' : 'Questions'} ${formatNumbers(group.numbers, allNumbers)}`;

      return `${questionText}, ${describeTeams(group.teams, sortedTeams, languages)}: no judge`;
    });
}

// "all teams", "French teams", "French and Spanish teams", or "team 3" / "teams 7–9, 12".
function describeTeams(missing: readonly PartTeam[], all: readonly PartTeam[], languages: readonly GapLanguage[]) {
  if (missing.length === all.length) {
    return 'all teams';
  }

  const missingIds = new Set(missing.map((team) => team.id));
  const whole = languages.filter((language) => {
    const teamsInLanguage = all.filter((team) => team.languageId === language.id);

    return teamsInLanguage.length > 0 && teamsInLanguage.every((team) => missingIds.has(team.id));
  });
  const wholeIds = new Set(whole.map((language) => language.id));

  if (whole.length > 0 && missing.every((team) => wholeIds.has(team.languageId))) {
    const names = whole.map((language) => language.name);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

    return `${list} teams`;
  }

  return `${missing.length === 1 ? 'team' : 'teams'} ${formatNumbers(
    missing.map((team) => team.number),
    all.map((team) => team.number)
  )}`;
}
