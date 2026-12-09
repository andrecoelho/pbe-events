// Fill in the blank (FB) questions (#14): a blank is 2 or more underscores in the prompt, and the answer has one
// part per blank, separated by commas ('defile, meat'), the way people write them. A key with a '|' splits on '|'
// instead: older keys, and a part that itself has a comma ('Shadrach, Meshach and Abednego | Babylon'). With one
// blank the whole answer is its one part. Every language has the same number of blanks. Shared by the event file import, the questions page and the team screen; the event home page's
// count (services/eventOverview.ts) does the same in SQL.

// 2 or more underscores. Global: use it with match() or split(), not test().
export const BLANK = /_{2,}/g;

// How a team's answer joins its parts, as saved (not the key's separator).
export const PART_SEPARATOR = ' | ';

export function countBlanks(prompt: string) {
  return prompt.match(BLANK)?.length ?? 0;
}

// The answer key's parts for a prompt with `blanks` blanks, trimmed; none for an empty answer.
export function answerParts(answer: string, blanks: number) {
  if (answer.trim() === '') {
    return [];
  }

  if (answer.includes('|')) {
    return answer.split('|').map((part) => part.trim());
  }

  return blanks <= 1 ? [answer.trim()] : answer.split(',').map((part) => part.trim());
}

// A Fill in the blank question is worth 1 point per blank (#63). The server sets its points from the prompts;
// where the languages disagree (a problem the editor flags), the largest count wins, and it's never below 1.
export function fillInTheBlankPoints(prompts: string[]) {
  return Math.max(1, ...prompts.map(countBlanks));
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// What's wrong with one translation, or null.
export function translationProblem(prompt: string, answer: string): string | null {
  const blanks = countBlanks(prompt);

  if (blanks === 0) {
    return 'The prompt has no blanks: mark each one with 2 or more underscores (____).';
  }

  const parts = answerParts(answer, blanks).length;

  if (parts !== blanks) {
    return `${count(blanks, 'blank')} but ${count(parts, 'answer part')}: give one part per blank, separated by commas.`;
  }

  return null;
}

// "en: 3, es: 2" when the languages' prompts have different numbers of blanks, or null when they all agree.
// Translations with no prompt yet are left out.
export function blankCountMismatch(translations: { lang: string; prompt: string }[]): string | null {
  const counts = translations
    .filter((translation) => translation.prompt.trim() !== '')
    .map((translation) => ({ lang: translation.lang, blanks: countBlanks(translation.prompt) }));

  if (new Set(counts.map((c) => c.blanks)).size <= 1) {
    return null;
  }

  return counts.map((c) => `${c.lang}: ${c.blanks}`).join(', ');
}
