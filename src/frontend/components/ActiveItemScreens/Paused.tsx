import logo from '@/assets/PBE-logo_600px.png';
import { secondsLeft, useServerNow } from '@/frontend/utils/serverClock';
import type { RunPause } from '@/types';

// One box of the pause countdown, like the question timer's (QuestionTimer), in blue.
const BOX =
  'size-16 rounded-xl text-base-100 text-4xl font-bold tabular-nums flex items-center justify-center bg-gradient-to-br ' +
  'from-sky-500 via-blue-500 to-indigo-600 shadow-inner ring-1 ring-accent/30 ring-offset-1 ring-offset-base-100';

// A pause countdown (#25) to `endsAt` (server time), or stopped at `pausedMs` left, in the top right corner: minutes and seconds in two boxes with a
// colon between them. It stays at 0:00 once it's over.
export const PauseCountdown = ({ endsAt, pausedMs = null }: { endsAt: number | null; pausedMs?: number | null }) => {
  const now = useServerNow(endsAt !== null);
  const left = Math.max(endsAt !== null ? secondsLeft(endsAt, now) : Math.ceil((pausedMs ?? 0) / 1000), 0);

  return (
    <div
      role='timer'
      aria-label={`${left} ${left === 1 ? 'second' : 'seconds'} left`}
      className='absolute top-4 right-4 flex items-center gap-1.5'
    >
      <span className={BOX}>{String(Math.floor(left / 60)).padStart(2, '0')}</span>
      <span className='text-4xl font-bold text-base-100' aria-hidden>
        :
      </span>
      <span className={BOX}>{String(left % 60).padStart(2, '0')}</span>
    </div>
  );
};

PauseCountdown.displayName = 'PauseCountdown';

// What every screen shows while the event is paused (#25): the host's pause message, with its countdown if they
// started one.
export const Paused = ({ pause }: { pause: Pick<RunPause, 'message' | 'endsAt' | 'pausedMs'> }) => {
  return (
    <div className='absolute inset-0 flex flex-col items-center justify-center text-base-100 gap-8 px-10'>
      <img src={logo} className='h-28' />
      <h1 className='text-5xl text-center whitespace-pre-wrap'>{pause.message}</h1>
      {(pause.endsAt !== null || pause.pausedMs !== null) && (
        <PauseCountdown endsAt={pause.endsAt} pausedMs={pause.pausedMs} />
      )}
    </div>
  );
};

Paused.displayName = 'Paused';
