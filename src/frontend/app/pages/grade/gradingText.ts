// How the Grade page words who graded what (#106). Judges see team counts, never team names.
import { graderName, graderShortName, type GradingSummary } from '@/grading';
import type { RunAnswer } from '@/types';

export function formatGradedTime(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const teams = (count: number) => `${count} ${count === 1 ? 'team' : 'teams'}`;

// First names, or full names when two graders share a first name.
function graderNames(graders: GradingSummary['graders']) {
  const short = graders.map((grader) => graderShortName(grader.name));

  return new Set(short).size === short.length ? short : graders.map((grader) => graderName(grader.name));
}

// A question's line: "Graded by Maria, 10:42"; while it's split, "Maria (10 teams) · 10 teams left"; then
// "Graded by Maria, Joe".
export function questionGradedText(summary: GradingSummary, formatTime = formatGradedTime) {
  if (summary.answered === 0) {
    return 'No answers yet';
  }

  if (summary.graded === 0) {
    return 'Not graded yet';
  }

  const names = graderNames(summary.graders);

  if (summary.complete) {
    return names.length === 1
      ? `Graded by ${names[0]}, ${formatTime(summary.lastGradedAt!)}`
      : `Graded by ${names.join(', ')}`;
  }

  const counts = names.map((name, i) => `${name} (${teams(summary.graders[i]!.count)})`);

  return `${counts.join(', ')} · ${teams(summary.answered - summary.graded)} left`;
}

// A team's points, on hover.
export function answerGradedText(
  answer: Pick<RunAnswer, 'grader' | 'points' | 'autoPoints'>,
  formatTime = formatGradedTime
) {
  if (answer.grader) {
    return `Graded by ${graderName(answer.grader.name)} at ${formatTime(answer.grader.at)}`;
  }

  return answer.autoPoints !== null && answer.points === null
    ? 'Graded automatically; not confirmed by a judge yet'
    : 'Not graded yet';
}
