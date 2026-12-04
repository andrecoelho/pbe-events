import { judgeProgress } from '@/grading';
import { numberRuns } from '@/judgeAssignments';
import { Icon } from '@/frontend/components/Icon';
import type { Question } from '@/frontend/app/pages/grade/gradeValt';
import type { Snapshot } from 'valtio';

// How many runs of questions left to show ("3–12", "15") before "and N more questions".
const SHOWN = 12;

// "My grading" (#106), always on top of the Grade page, so a judge sees at a glance whether their job is done. A
// question is done for them when every answer in their part has a grader, whoever graded it. Their part is every
// question and team, or what their assignment gives them (#28). Owners and admins see it for the view they picked.
export const MyGrading = ({
  questions,
  teamIds,
  label = 'My grading',
  onSelect
}: {
  questions: Snapshot<Question[]>;
  teamIds?: ReadonlySet<string>;
  label?: string;
  onSelect: (questionId: string) => void;
}) => {
  const progress = judgeProgress(questions, teamIds);
  // What's left as runs of consecutive questions (a question that's done or has no answers yet breaks a run), each
  // a button to its first question; 90 questions read as a few ranges, not 90 buttons.
  const numbers = questions.map((question) => question.number).toSorted((a, b) => a - b);
  const runs = numberRuns(
    progress.remaining.map((question) => question.number),
    numbers
  ).map(([from, to]) => ({ from, to, id: progress.remaining.find((question) => question.number === from)!.id }));
  const hidden = runs
    .slice(SHOWN)
    .reduce((count, run) => count + numbers.indexOf(run.to) - numbers.indexOf(run.from) + 1, 0);
  const notAnswered =
    progress.notAnswered > 0
      ? `${progress.notAnswered} ${progress.notAnswered === 1 ? 'question has' : 'questions have'} no answers yet.`
      : '';

  if (progress.total === 0) {
    return (
      <section aria-label='My grading' className='flex-none bg-base-200 px-8 py-2 text-sm text-base-content/70'>
        {label}: no answers to grade yet.
      </section>
    );
  }

  if (progress.done === progress.total) {
    return (
      <section aria-label='My grading' className='flex-none px-8 py-2'>
        <div role='status' className='alert alert-success alert-soft py-2'>
          <Icon name='academic-cap' className='size-5' />
          <span className='font-semibold'>
            {label === 'My grading' ? 'All your questions are graded' : `${label}: all questions graded`}
          </span>
          {notAnswered && <span className='text-sm opacity-80'>{notAnswered}</span>}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label='My grading'
      className='flex-none bg-base-200 px-8 py-2 flex flex-wrap items-center gap-x-4 gap-y-1'
    >
      <span role='status' className='font-semibold'>
        {label}: {progress.done} of {progress.total} questions done
      </span>
      <progress className='progress progress-success w-32' value={progress.done} max={progress.total} />
      <span className='flex flex-wrap items-center gap-1 text-sm'>
        Left:
        {runs.slice(0, SHOWN).map(({ from, to, id }) => (
          <button
            key={id}
            className='btn btn-xs btn-warning btn-soft border-amber-600 text-amber-800 tabular-nums'
            aria-label={from === to ? `Go to question ${from}` : `Go to questions ${from}–${to}`}
            onClick={() => onSelect(id)}
          >
            {from === to ? from : `${from}–${to}`}
          </button>
        ))}
        {hidden > 0 && (
          <span>
            and {hidden} more {hidden === 1 ? 'question' : 'questions'}
          </span>
        )}
      </span>
      {notAnswered && <span className='text-sm text-base-content/60'>{notAnswered}</span>}
    </section>
  );
};

MyGrading.displayName = 'MyGrading';
