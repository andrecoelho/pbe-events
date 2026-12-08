import { judgeProgress } from '@/grading';
import { numberRuns } from '@/judgeAssignments';
import { Icon } from '@/frontend/components/Icon';
import type { Question } from '@/frontend/app/pages/grade/gradeValt';
import type { ReactNode } from 'react';
import type { Snapshot } from 'valtio';

// How many runs of questions left to show ("3–12", "15") before "and N more questions".
const SHOWN = 12;

// "My grading" (#106), always on top of the Grade page, so a judge sees at a glance whether their job is done. A
// question is done for them when every answer in their part has a grader, whoever graded it. Their part is every
// question and team, or what their assignment gives them (#28). Owners and admins see it for the view they picked:
// the judges picker starts the bar in place of its label, and a coverage gaps warning (#113) ends it.
export const MyGrading = ({
  questions,
  teamIds,
  picker,
  gaps,
  onSelect
}: {
  questions: Snapshot<Question[]>;
  teamIds?: ReadonlySet<string>;
  picker?: ReactNode;
  gaps?: ReactNode;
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
  // Without the picker the bar says whose grading it is.
  const label = picker ? '' : 'My grading: ';
  const allDone = progress.total > 0 && progress.done === progress.total;
  const bar = 'flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2';

  return (
    <section aria-label={picker ? 'Grading' : 'My grading'} className='flex-none px-8 pt-4'>
      {allDone ? (
        <div className={`alert alert-success alert-soft border border-success/40 ${bar}`}>
          <Icon name='academic-cap' className='size-5' />
          {picker}
          <span role='status' className='font-semibold'>
            {picker ? 'All questions graded' : 'All your questions are graded'}
          </span>
          {notAnswered && <span className='text-sm'>{notAnswered}</span>}
          {gaps}
        </div>
      ) : (
        <div className={`surface ${bar}`}>
          {picker}
          {progress.total === 0 ? (
            <span role='status' className='text-sm text-base-content/80'>
              {label ? `${label}no answers to grade yet.` : 'No answers to grade yet.'}
            </span>
          ) : (
            <>
              <span role='status' className='font-semibold'>
                {label}
                {progress.done} of {progress.total} questions done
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
              {notAnswered && <span className='text-sm text-base-content/70'>{notAnswered}</span>}
            </>
          )}
          {gaps}
        </div>
      )}
    </section>
  );
};

MyGrading.displayName = 'MyGrading';
