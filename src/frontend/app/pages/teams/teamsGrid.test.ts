import { describe, expect, test } from 'bun:test';
import { copyAllRows, nextTeamName, parseLanguage, planPaste, type GridLanguage, type GridTeam } from './teamsGrid';

const languages: GridLanguage[] = [
  { id: 'l-en', code: 'en', name: 'English' },
  { id: 'l-es', code: 'es', name: 'Spanish' }
];

const teams: GridTeam[] = [
  { id: 't1', name: 'Eagles', number: 1, languageId: 'l-en', joinCode: 'K7P4QX' },
  { id: 't2', name: 'Lions', number: 2, languageId: 'l-es', joinCode: 'M3R9TW' }
];

describe('parseLanguage', () => {
  test('matches a name or a code, ignoring case', () => {
    expect(parseLanguage('spanish', languages)?.id).toBe('l-es');
    expect(parseLanguage(' EN ', languages)?.id).toBe('l-en');
    expect(parseLanguage('French', languages)).toBeNull();
  });
});

describe('planPaste', () => {
  test('a column of names below the last team adds teams in the first language', () => {
    const plan = planPaste('Owls\nBears\n\n', { row: 2, column: 1 }, teams, languages);

    expect(plan.teams).toEqual([
      { index: 2, name: 'Owls', languageId: 'l-en' },
      { index: 3, name: 'Bears', languageId: 'l-en' }
    ]);
    expect(plan.newTeams).toBe(2);
    expect(plan.warnings).toEqual([]);
  });

  test('names and languages over existing teams rename them, and the rest spill into new teams', () => {
    const plan = planPaste('Hawks\tes\nLions\tSpanish\nFoxes\tSpanish', { row: 0, column: 1 }, teams, languages);

    expect(plan.teams).toEqual([
      { index: 0, id: 't1', name: 'Hawks', languageId: 'l-es' },
      { index: 2, name: 'Foxes', languageId: 'l-es' }
    ]);
  });

  test('a header row places the columns by name, and the number and code columns are ignored', () => {
    const text = '#\tLanguage\tName\tJoin code\n1\tSpanish\tEagles\tK7P-4QX\n3\tEnglish\tOwls\t';
    const plan = planPaste(text, { row: 0, column: 0 }, teams, languages);

    expect(plan.teams).toEqual([
      { index: 0, id: 't1', languageId: 'l-es' },
      { index: 1, id: 't2', name: 'Owls', languageId: 'l-en' }
    ]);
  });

  test('copying everything and pasting it back changes nothing', () => {
    const text = copyAllRows(teams, languages)
      .map((row) => row.join('\t'))
      .join('\n');

    expect(planPaste(text, { row: 0, column: 0 }, teams, languages)).toEqual({ teams: [], newTeams: 0, warnings: [] });
  });

  test('names can trade places, but a name two teams would share is skipped', () => {
    expect(planPaste('Lions\nEagles', { row: 0, column: 1 }, teams, languages).teams).toEqual([
      { index: 0, id: 't1', name: 'Lions' },
      { index: 1, id: 't2', name: 'Eagles' }
    ]);

    const plan = planPaste('Lions\nOwls\nOwls', { row: 0, column: 1 }, teams, languages);

    expect(plan.teams.map((entry) => entry.name)).toEqual(['Owls']);
    expect(plan.warnings).toHaveLength(2);
  });

  test('unknown languages and nameless new rows are reported', () => {
    const plan = planPaste('Eagles\tKlingon\n\tSpanish', { row: 0, column: 1 }, teams, languages);

    expect(plan.teams).toEqual([]);
    expect(plan.warnings).toEqual(['Team 1: “Klingon” isn’t one of the event’s languages.']);

    const added = planPaste('\tSpanish', { row: 2, column: 1 }, teams, languages);

    expect(added.teams).toEqual([]);
    expect(added.warnings).toEqual(['Row 3: a new team needs a name, so it wasn’t added.']);
  });
});

describe('nextTeamName', () => {
  test('skips names already taken', () => {
    expect(nextTeamName(teams)).toBe('Team 3');
    expect(nextTeamName([...teams, { ...teams[0]!, id: 't3', name: 'Team 3', number: 3 }])).toBe('Team 4');
  });
});
