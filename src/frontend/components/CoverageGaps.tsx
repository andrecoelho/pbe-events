// The questions some team has no judge for (#113), as a strip of every question number in columns of ten (the Run
// page's question picker) with the gaps marked. Clicking a number says which teams it's missing. The Permissions page
// shows it in a panel beside its table; the Grade page in a popover behind a short warning.
import { QuestionPicker } from '@/frontend/components/QuestionPicker';
import type { QuestionGap } from '@/judgeAssignments';
import { useState } from 'react';

type Props = {
  questions: readonly { id: string; number: number }[];
  gaps: readonly QuestionGap[];
};

// "3 questions have teams no judge grades."
export const gapsSummary = (gaps: readonly QuestionGap[]) =>
  `${gaps.length === 1 ? '1 question has' : `${gaps.length} questions have`} teams no judge grades.`;

export const CoverageGapsStrip = ({ questions, gaps }: Props) => {
  const [picked, setPicked] = useState<number | null>(null);
  const byNumber = new Map(gaps.map((gap) => [gap.number, gap]));
  const shown = picked ?? gaps[0]?.number;
  const gap = shown === undefined ? undefined : byNumber.get(shown);
  const sorted = [...questions].sort((a, b) => a.number - b.number);

  return (
    <>
      <QuestionPicker
        questions={sorted}
        buttonClass={(question) =>
          `${byNumber.has(question.number) ? 'btn-warning' : 'btn-ghost text-base-content/70'} ${
            question.number === shown ? 'ring-2 ring-base-content/60' : ''
          }`
        }
        onPick={(question) => setPicked(question.number)}
      />
      {shown !== undefined && (
        <p role='status' className='text-xs mt-2'>
          <span className='font-semibold'>Question {shown}:</span>{' '}
          {gap ? `no judge for ${gap.description}` : 'every team has a judge'}
        </p>
      )}
    </>
  );
};

CoverageGapsStrip.displayName = 'CoverageGapsStrip';
