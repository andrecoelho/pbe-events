// Who graded what (#106), shared by the server and the Run, Grade and Questions pages. An answer is graded once a
// person grades it (`grader`); automatic points alone leave it ungraded. A question is fully graded when it has
// answers and every one of them has a grader.
import type { Grader, RunAnswer } from '@/types';

type GradedAnswer = Pick<RunAnswer, 'answerId' | 'teamId' | 'grader'>;

// The answers given to a question, in a judge's part of it (#28): the teams in `teamIds`, or every team when it's
// undefined.
export function answersInPart<T extends GradedAnswer>(
  answers: Readonly<Record<string, T>>,
  teamIds?: ReadonlySet<string>
): T[] {
  return Object.values(answers).filter((answer) => answer.answerId && (!teamIds || teamIds.has(answer.teamId)));
}

export type GraderCount = { name: string | null; count: number };

export type GradingSummary = {
  // Answers given, and how many of them have a grader.
  answered: number;
  graded: number;
  // Every answer has a grader (and there is at least one answer).
  complete: boolean;
  // Who graded them, in the order they started, with how many answers each.
  graders: GraderCount[];
  // When the last one was graded (ms since the epoch); null when none is.
  lastGradedAt: number | null;
};

export function gradingSummary(answers: readonly GradedAnswer[]): GradingSummary {
  const graded = answers
    .map((answer) => answer.grader)
    .filter((grader): grader is Grader => grader !== null)
    .sort((a, b) => a.at - b.at);
  const graders = new Map<string, GraderCount>();

  for (const grader of graded) {
    const key = grader.userId ?? '';
    const entry = graders.get(key) ?? { name: grader.name, count: 0 };

    entry.count += 1;
    graders.set(key, entry);
  }

  return {
    answered: answers.length,
    graded: graded.length,
    complete: answers.length > 0 && graded.length === answers.length,
    graders: [...graders.values()],
    lastGradedAt: graded.at(-1)?.at ?? null
  };
}

// The question has answers and every one of them has a grader (in the part: the teams in `teamIds`, #28).
export function isQuestionGraded(answers: Readonly<Record<string, GradedAnswer>>, teamIds?: ReadonlySet<string>) {
  return gradingSummary(answersInPart(answers, teamIds)).complete;
}

// How graded a question is, in the part: 'none' (nothing graded, or no answers), 'partial' or 'full' (#28).
export function questionGradedState(
  answers: Readonly<Record<string, GradedAnswer>>,
  teamIds?: ReadonlySet<string>
): 'none' | 'partial' | 'full' {
  const summary = gradingSummary(answersInPart(answers, teamIds));

  return summary.complete ? 'full' : summary.graded > 0 ? 'partial' : 'none';
}

// A grader as the pages name them; "unknown" for answers graded before graders were recorded.
export function graderName(name: string | null) {
  return name ?? 'unknown';
}

// The short form for lists ("Maria" for "Maria Silva").
export function graderShortName(name: string | null) {
  return name ? (name.split(' ')[0] ?? name) : 'unknown';
}

type GradedQuestion = { id: string; number: number; answers: Readonly<Record<string, GradedAnswer>> };

export type JudgeProgress = {
  // Questions with answers in the judge's part, and how many of them are done (every one of those answers has a
  // grader, whoever graded it).
  total: number;
  done: number;
  // The ones not done, in question order.
  remaining: { id: string; number: number }[];
  // Questions with no answers in the judge's part yet: nothing to grade.
  notAnswered: number;
};

// A judge's grading progress over their part (#106): the questions given (#28 narrows them to the judge's
// assignment) and the teams in `teamIds`, or every team when it's undefined.
export function judgeProgress(questions: readonly GradedQuestion[], teamIds?: ReadonlySet<string>): JudgeProgress {
  const progress: JudgeProgress = { total: 0, done: 0, remaining: [], notAnswered: 0 };

  for (const question of [...questions].sort((a, b) => a.number - b.number)) {
    const summary = gradingSummary(answersInPart(question.answers, teamIds));

    if (summary.answered === 0) {
      progress.notAnswered += 1;
    } else if (summary.complete) {
      progress.total += 1;
      progress.done += 1;
    } else {
      progress.total += 1;
      progress.remaining.push({ id: question.id, number: question.number });
    }
  }

  return progress;
}
