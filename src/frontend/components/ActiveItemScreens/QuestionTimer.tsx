import { Icon } from '@/frontend/components/Icon';
import { secondsLeft, useServerNow } from '@/frontend/utils/serverClock';

interface Props {
  seconds: number; // total seconds for the timer
  active?: boolean; // whether to render the timer (default: true)
  locked?: boolean; // whether the question is locked (default: false)
  // The deadline in server time while the timer runs, the time left while the run is paused; both null when
  // there's no timer (#47). The page counts down on its own.
  endsAt?: number | null;
  pausedMs?: number | null;
  // Seconds after `endsAt` that answers are still taken, and whether the server has said they're over (#21).
  gracePeriod?: number;
  isTimeUp?: boolean;
  // The team page and presenter show 0 on plain red through the grace period instead of counting it up.
  hideGrace?: boolean;
}

const RED = 'from-orange-500 via-red-500 to-rose-600';
const GREEN = 'from-green-500 via-emerald-500 to-teal-600';

// Diagonal stripes over the red during the grace period (#21).
const GRACE_STRIPES = 'repeating-linear-gradient(-45deg, rgb(255 255 255 / 0.28) 0 6px, transparent 6px 12px)';

export const QuestionTimer = ({
  seconds,
  active = true,
  locked = false,
  endsAt = null,
  pausedMs = null,
  gracePeriod = 0,
  isTimeUp = false,
  hideGrace = false
}: Props) => {
  const now = useServerNow(active && !locked && !isTimeUp && endsAt !== null);
  const hasStartTime = endsAt !== null || pausedMs !== null;
  const remainingSeconds =
    endsAt !== null ? secondsLeft(endsAt, now) : pausedMs !== null ? Math.ceil(pausedMs / 1000) : seconds;
  const percentRemaining = (remainingSeconds / seconds) * 100;
  // Past the deadline: counting up through the grace period, then over (also once the server says so).
  const overMs = endsAt !== null ? now - endsAt : 0;
  const isOver = isTimeUp || (endsAt !== null && overMs >= gracePeriod * 1000);
  const inGrace = !isOver && endsAt !== null && overMs >= 0;

  // Determine gradient class based on percentage
  let gradientClass = 'from-slate-500 via-gray-700 to-slate-900'; // Default inactive state
  let timerContent: React.ReactNode = seconds.toString();
  // For screen readers and the browser tests (e2e/).
  let label = `${seconds} seconds`;
  let stripes = false;

  if (!active) {
    gradientClass = 'from-slate-500 via-gray-700 to-slate-900';
    timerContent = seconds.toString();
  } else if (locked) {
    gradientClass = 'from-gray-500 via-gray-600 to-gray-700'; // Locked (gray)
    timerContent = <Icon name='lock-closed' className='size-10 text-base-100' />;
    label = 'Locked';
  } else if (isOver) {
    gradientClass = RED;
    timerContent = <Icon name='clock-slash' className='size-10 text-base-100' />;
    label = 'Time is up';
  } else if (inGrace && hideGrace) {
    gradientClass = RED;
    timerContent = 0;
    label = '0 seconds left';
  } else if (inGrace) {
    const graceSeconds = Math.min(Math.floor(overMs / 1000), gracePeriod);

    gradientClass = RED;
    stripes = true;
    timerContent = graceSeconds;
    label = `Grace period: ${graceSeconds} of ${gracePeriod} ${gracePeriod === 1 ? 'second' : 'seconds'}`;
  } else if (hasStartTime) {
    timerContent = remainingSeconds;
    label = `${remainingSeconds} ${remainingSeconds === 1 ? 'second' : 'seconds'} left`;

    if (percentRemaining <= 20) {
      gradientClass = RED; // < 20% red
    } else if (percentRemaining <= 50) {
      gradientClass = 'from-yellow-500 via-orange-500 to-amber-600'; // 20-50% yellow
    } else {
      gradientClass = GREEN; // > 50% green
    }
  } else {
    timerContent = '∞';
    label = 'No time limit';
    gradientClass = GREEN; // No timer (green, #21)
  }

  return (
    <div
      role='timer'
      aria-label={label}
      className={`absolute top-4 right-4 size-16 overflow-hidden rounded-xl text-base-100 text-4xl font-bold flex items-center justify-center bg-gradient-to-br ${gradientClass} shadow-inner ring-1 ring-accent/30 ring-offset-1 ring-offset-base-100`}
    >
      {stripes && (
        <span
          data-testid='grace-stripes'
          className='absolute inset-0'
          style={{ backgroundImage: GRACE_STRIPES }}
          aria-hidden
        />
      )}
      <span className='relative'>{timerContent}</span>
    </div>
  );
};

QuestionTimer.displayName = 'QuestionTimer';
