// Owners' and admins' views of the Grade page (#28): All, or exactly what one judge sees. The judges popover lists
// each judge with how far along they are; picking one switches to their view, All switches back. Questions × teams
// no judge's assignment covers are noted under it.
import type { GradeStore, Question } from '@/frontend/app/pages/grade/gradeValt';
import { Icon } from '@/frontend/components/Icon';
import { judgeProgress } from '@/grading';
import { coverageGaps, partHasQuestion, partTeamIds } from '@/judgeAssignments';
import type { CSSProperties } from 'react';
import type { Snapshot } from 'valtio';

const POPOVER_ID = 'Grade__judges';

// "8 of 10 questions done", "all done", or "nothing to grade yet".
function judgeLine(
  questions: Snapshot<Question[]>,
  part: Snapshot<NonNullable<GradeStore['parts']['judges']>[number]['part']>
) {
  const progress = judgeProgress(
    questions.filter((question) => partHasQuestion(part, question.id)),
    partTeamIds(part)
  );

  if (progress.total === 0) {
    return 'nothing to grade yet';
  }

  return progress.done === progress.total ? 'all done' : `${progress.done} of ${progress.total} questions done`;
}

export const JudgeViews = ({
  store,
  onView
}: {
  store: Snapshot<GradeStore>;
  onView: (userId: string | null) => void;
}) => {
  const judges = store.parts.judges;

  if (!judges || judges.length === 0) {
    return null;
  }

  const viewed = judges.find((judge) => judge.userId === store.view);
  const gaps = coverageGaps(
    judges.map((judge) => judge.part),
    store.questions,
    store.parts.teams,
    store.parts.languages
  );

  const pick = (userId: string | null) => {
    document.getElementById(POPOVER_ID)?.hidePopover();
    onView(userId);
  };

  return (
    <section aria-label='Judges' className='flex-none px-8 pt-2 flex flex-wrap items-center gap-3 text-sm'>
      <button
        className='btn btn-sm btn-outline'
        popoverTarget={POPOVER_ID}
        style={{ anchorName: '--grade-judges' } as CSSProperties}
      >
        <Icon name='user-group' className='size-4' />
        {viewed ? `${viewed.name}’s view` : 'All judges'}
        <Icon name='chevron-down' className='size-3' />
      </button>
      <div
        id={POPOVER_ID}
        popover='auto'
        aria-label='Judges'
        className='dropdown bg-base-100 rounded-box z-20 mt-1 p-1 shadow-lg border border-base-300'
        style={{ positionAnchor: '--grade-judges' } as CSSProperties}
      >
        <ul className='menu menu-sm w-80'>
          <li>
            <button className={store.view === null ? 'menu-active' : ''} onClick={() => pick(null)}>
              <span className='font-semibold'>All</span>
              <span className='opacity-70'>every question and team</span>
            </button>
          </li>
          {judges.map((judge) => (
            <li key={judge.userId}>
              <button className={store.view === judge.userId ? 'menu-active' : ''} onClick={() => pick(judge.userId)}>
                <span className='font-semibold'>{judge.name}:</span>
                <span className='opacity-70'>
                  {judgeLine(store.questions, judge.part)}
                  {!judge.hasAssignment && ' (no assignment: everything)'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {gaps.length > 0 && (
        <div role='note' aria-label='Coverage gaps' className='alert alert-warning py-1 px-3 gap-2 text-sm'>
          <Icon name='exclamation-triangle' className='size-4' />
          <span>
            <span className='font-semibold'>Coverage gaps:</span> {gaps.join('; ')}
          </span>
        </div>
      )}
    </section>
  );
};

JudgeViews.displayName = 'JudgeViews';
