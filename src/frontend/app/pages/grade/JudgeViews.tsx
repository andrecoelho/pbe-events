// Owners' and admins' views of the Grade page (#28), shown in the grading bar. The judges picker lists each judge with
// how far along they are; picking one switches to their view, All switches back. Questions × teams no judge's
// assignment covers get a short warning, whose button opens the gaps as a question strip (#113).
import type { GradeStore, Question } from '@/frontend/app/pages/grade/gradeValt';
import { CoverageGapsStrip, gapsSummary } from '@/frontend/components/CoverageGaps';
import { Icon } from '@/frontend/components/Icon';
import { judgeProgress } from '@/grading';
import { partHasQuestion, partTeamIds, uncoveredQuestions } from '@/judgeAssignments';
import type { CSSProperties } from 'react';
import type { Snapshot } from 'valtio';

const POPOVER_ID = 'Grade__judges';
const GAPS_POPOVER_ID = 'Grade__gaps';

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

// Whether the event has judges, so an owner or admin gets the picker.
export const hasJudges = (store: Snapshot<GradeStore>) => (store.parts.judges?.length ?? 0) > 0;

export const JudgePicker = ({
  store,
  onView
}: {
  store: Snapshot<GradeStore>;
  onView: (userId: string | null) => void;
}) => {
  const judges = store.parts.judges ?? [];
  const viewed = judges.find((judge) => judge.userId === store.view);

  const pick = (userId: string | null) => {
    document.getElementById(POPOVER_ID)?.hidePopover();
    onView(userId);
  };

  return (
    <>
      <button
        className='btn btn-sm shadow-none bg-base-100 border-slate-300 hover:bg-slate-100'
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
    </>
  );
};

JudgePicker.displayName = 'JudgePicker';

// At the end of the grading bar.
export const CoverageGapsNote = ({ store }: { store: Snapshot<GradeStore> }) => {
  const gaps = uncoveredQuestions(
    (store.parts.judges ?? []).map((judge) => judge.part),
    store.questions,
    store.parts.teams,
    store.parts.languages
  );

  if (gaps.length === 0) {
    return null;
  }

  return (
    <div role='note' aria-label='Coverage gaps' className='alert alert-warning ml-auto py-1 px-3 gap-2 text-sm'>
      <Icon name='exclamation-triangle' className='size-4' />
      <span>{gapsSummary(gaps)}</span>
      <button
        className='btn btn-xs shadow-none'
        popoverTarget={GAPS_POPOVER_ID}
        style={{ anchorName: '--grade-gaps' } as CSSProperties}
      >
        Show gaps
      </button>
      <div
        id={GAPS_POPOVER_ID}
        popover='auto'
        aria-label='Coverage gaps'
        className='dropdown bg-base-100 rounded-box z-20 mt-1 p-3 shadow-lg border border-base-300 w-min min-w-44'
        style={{ positionAnchor: '--grade-gaps' } as CSSProperties}
      >
        <CoverageGapsStrip questions={store.questions} gaps={gaps} />
      </div>
    </div>
  );
};

CoverageGapsNote.displayName = 'CoverageGapsNote';
