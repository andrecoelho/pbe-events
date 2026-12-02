// Shown while the host browses away from the live item (#24): what the presenter and teams see, its timer and
// answers, and the controls that act on it.
import { useRunValt } from '@/frontend/app/pages/runs/runValt';
import { Icon } from '@/frontend/components/Icon';
import { secondsLeft, useServerNow } from '@/frontend/utils/serverClock';
import { isQuestionGraded } from '@/grading';
import type { ActiveItem } from '@/types';
import type { Snapshot } from 'valtio';
import { useSnapshot } from 'valtio';

const PHASE_NAMES = { reading: 'reading', prompt: 'open for answers', answer: 'answer' } as const;

const describe = (item: Snapshot<ActiveItem> | null) => {
  if (!item) return 'nothing yet';
  if (item.type === 'title') return 'the title';
  if (item.type === 'slide') return `Slide ${item.number}`;

  return `Question ${item.number}, ${PHASE_NAMES[item.phase]}`;
};

interface Props {
  // Browsing landed on the live item: still detached until Show this or Back to live.
  viewingLive: boolean;
  onLock: () => void;
  onUnlock: () => void;
  onRemoveTimer: () => void;
  onRestartTimer: () => void;
  // #93: only the device in control of the run changes the live question; an observer just sees it.
  canControl: boolean;
}

export const NotLiveBanner = ({ viewingLive, onLock, onUnlock, onRemoveTimer, onRestartTimer, canControl }: Props) => {
  const valt = useRunValt();
  const snap = useSnapshot(valt.store);
  const live = snap.run.activeItem;
  const hasAnswers = live?.type === 'question' && live.phase !== 'reading';
  const prompt = live?.type === 'question' && live.phase === 'prompt' ? live : null;
  const now = useServerNow(prompt !== null && prompt.endsAt !== null && !prompt.locked);

  let time: string | null = null;

  if (prompt && !prompt.locked) {
    if (prompt.isTimeUp) {
      time = 'Time is up';
    } else if (prompt.endsAt !== null) {
      time = `${secondsLeft(prompt.endsAt, now)} s left`;
    } else if (prompt.pausedMs !== null) {
      time = `${Math.ceil(prompt.pausedMs / 1000)} s left, paused`;
    } else {
      time = 'No time limit';
    }
  }

  const answered = hasAnswers ? Object.values(live.answers).filter((answer) => answer.answerId != null).length : 0;
  const graded = hasAnswers && isQuestionGraded(live.answers);
  const hasTimer = prompt !== null && (prompt.endsAt !== null || prompt.pausedMs !== null);

  return (
    <div role='status' aria-label='Not live' className='alert alert-warning w-200 mb-4 flex flex-wrap'>
      <Icon name='exclamation-triangle' className='size-5' />
      <div className='flex-1'>
        <div className='font-semibold'>
          {viewingLive
            ? `Browsing: teams are seeing ${describe(live)}, shown here.`
            : `Browsing: teams are seeing ${describe(live)}.`}
        </div>
        {hasAnswers && (
          <div className='text-sm'>
            {[time, `${answered} answered`, live.locked ? 'locked' : null].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>

      {canControl && hasAnswers && !graded && (
        <div className='flex flex-wrap gap-1'>
          {live.locked ? (
            <button className='btn btn-xs btn-outline' onClick={onUnlock}>
              <Icon name='lock-open' className='size-3' />
              Unlock live question
            </button>
          ) : (
            <button className='btn btn-xs btn-outline' onClick={onLock}>
              <Icon name='lock-closed' className='size-3' />
              Lock live question
            </button>
          )}
          {prompt && hasTimer && (
            <button className='btn btn-xs btn-outline' onClick={onRemoveTimer}>
              <Icon name='bell-slash' className='size-3' />
              Remove live timer
            </button>
          )}
          {prompt && (
            <button className='btn btn-xs btn-outline' onClick={() => onRestartTimer()}>
              <Icon name='arrow-path' className='size-3' />
              Restart live timer
            </button>
          )}
        </div>
      )}
    </div>
  );
};

NotLiveBanner.displayName = 'NotLiveBanner';
