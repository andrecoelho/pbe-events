// Automatic grading for True/False and Fill in the blank (#64), shared by the server (which stores the points in
// answers.auto_points_awarded as each answer is saved) and the Grade screen (which shows the "accents differ" hint).
// Points questions are free text, so judges grade them. A judge's points always win over these.
import { answerParts, PART_SEPARATOR } from '@/fillInTheBlank';
import type { QuestionType } from '@/types';

// Letters and digits only, lowercased: case, punctuation and spaces don't count ("Abed-nego" = "abednego").
// With accents kept, "é" and "e" still differ.
function normalize(text: string, keepAccents: boolean) {
  const decomposed = text.normalize('NFKD').toLowerCase();

  return (
    keepAccents ? decomposed.replace(/[^\p{L}\p{N}\p{M}]/gu, '') : decomposed.replace(/[^\p{L}\p{N}]/gu, '')
  ).normalize('NFC');
}

// 'match', 'accents' (only matches once accents are ignored), or 'no'. An empty answer never matches.
export function compareAnswer(given: string, expected: string): 'match' | 'accents' | 'no' {
  const plain = normalize(given, false);

  if (plain === '' || plain !== normalize(expected, false)) {
    return 'no';
  }

  return normalize(given, true) === normalize(expected, true) ? 'match' : 'accents';
}

export interface AutoGrade {
  // null for Points questions, which judges grade.
  points: number | null;
  // Some part only matched because accents were ignored: worth a judge's look.
  accentsDiffer: boolean;
}

// `key` is the answer for the team's language: "true"/"false" for TF, the parts for FB (src/fillInTheBlank.ts;
// a FB question's points are its number of blanks).
// `answer` is the team's, as saved: "true"/"false" for TF, parts joined with ' | ' ('__' for an empty blank) for FB.
export function autoGrade(type: QuestionType, key: string, answer: string, maxPoints: number): AutoGrade {
  if (type === 'TF') {
    return { points: answer.trim() === key.trim() ? maxPoints : 0, accentsDiffer: false };
  }

  if (type === 'FB') {
    const given = answer.split(PART_SEPARATOR).map((part) => (part.trim() === '__' ? '' : part));
    const results = answerParts(key, maxPoints).map((expected, i) => compareAnswer(given[i] ?? '', expected));
    const correct = results.filter((result) => result !== 'no').length;

    // 1 point per blank (#63); never more than the question is worth.
    return { points: Math.min(correct, maxPoints), accentsDiffer: results.includes('accents') };
  }

  return { points: null, accentsDiffer: false };
}
