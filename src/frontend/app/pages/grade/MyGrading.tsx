import { judgeProgress } from '@/grading';
import { Icon } from '@/frontend/components/Icon';
import type { Question } from '@/frontend/app/pages/grade/gradeValt';
import type { Snapshot } from 'valtio';

// How many questions are left to show by number before "and N more".
const SHOWN = 20;

// "My grading" (#106), always on top of the Grade page, so a judge sees at a glance whether their job is done. A
// question is done for them when every answer in their part has a grader, whoever graded it. Their part is every
// question and team until #28 adds assignments.
export const MyGrading = ({
  questions,
  onSelect
}: {
  questions: Snapshot<Question[]>;
  onSelect: (questionId: string) => void;
}) => {
  const progress = judgeProgress(questions);
  const notAnswered =
    progress.notAnswered > 0
      ? `${progress.notAnswered} ${progress.notAnswered === 1 ? 'question has' : 'questions have'} no answers yet.`
      : '';

  if (progress.total === 0) {
    return (
      <section aria-label='My grading' className='flex-none bg-base-200 px-8 py-2 text-sm text-base-content/70'>
        My grading: no answers to grade yet.
      </section>
    );
  }

  if (progress.done === progress.total) {
    return (
      <section aria-label='My grading' className='flex-none px-8 py-2'>
        <div role='status' className='alert alert-success alert-soft py-2'>
          <Icon name='academic-cap' className='size-5' />
          <span className='font-semibold'>All your questions are graded</span>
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
        My grading: {progress.done} of {progress.total} questions done
      </span>
      <progress className='progress progress-success w-32' value={progress.done} max={progress.total} />
      <span className='flex flex-wrap items-center gap-1 text-sm'>
        Left:
        {progress.remaining.slice(0, SHOWN).map((question) => (
          <button
            key={question.id}
            className='btn btn-xs btn-warning btn-soft'
            aria-label={`Go to question ${question.number}`}
            onClick={() => onSelect(question.id)}
          >
            {question.number}
          </button>
        ))}
        {progress.remaining.length > SHOWN && <span>and {progress.remaining.length - SHOWN} more</span>}
      </span>
      {notAnswered && <span className='text-sm text-base-content/60'>{notAnswered}</span>}
    </section>
  );
};

MyGrading.displayName = 'MyGrading';
