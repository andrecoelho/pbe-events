// Shown while the host browses away from the live item (#24): what the presenter and teams see, its timer and
// answers. Its controls are on the live item: Back to live.
import { useRunValt } from '@/frontend/app/pages/runs/runValt';
import { Icon } from '@/frontend/components/Icon';
import { secondsLeft, useServerNow } from '@/frontend/utils/serverClock';
import type { ActiveItem } from '@/types';
import type { Snapshot } from 'valtio';
import { useSnapshot } from 'valtio';

const PHASE_NAMES = { reading: 'reading', prompt: 'open for answers', answer: 'answer' } as const;

const describe = (item: Snapshot<ActiveItem> | null) => {
  if (!item) return 'nothing yet';
  if (item.type === 'slide') return `Slide ${item.number}`;
  if (item.type === 'pause') return `Slide ${item.number} (pause)`;

  return `Question ${item.number}, ${PHASE_NAMES[item.phase]}`;
};

interface Props {
  // Browsing landed on the live item: still detached until Show this or Back to live.
  viewingLive: boolean;
}

export const NotLiveBanner = ({ viewingLive }: Props) => {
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
    </div>
  );
};

NotLiveBanner.displayName = 'NotLiveBanner';
