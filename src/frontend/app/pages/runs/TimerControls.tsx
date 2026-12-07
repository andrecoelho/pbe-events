import { useState, type CSSProperties, type FormEvent } from 'react';

import { Icon } from '@/frontend/components/Icon';

const MENU_ID = 'restart-timer-menu';

interface Props {
  seconds: number; // the question's full time
  canPause: boolean; // the countdown is running (or paused by the host)
  paused: boolean; // the host paused the timer itself
  onPause: () => void;
  onResume: () => void;
  onRestart: (seconds?: number) => void;
}

// The open question's timer (#21): pause or resume the countdown (only the timer, not the run), restart it at its full
// time, or (the chevron) open a menu to start it at another number of seconds.
export const TimerControls = ({ seconds, canPause, paused, onPause, onResume, onRestart }: Props) => {
  const [value, setValue] = useState(String(seconds));
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 3600;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (valid) {
      onRestart(parsed);
      document.getElementById(MENU_ID)?.hidePopover();
    }
  };

  return (
    <>
      <div className='join'>
        {canPause && (
          <button
            className='btn btn-outline join-item tooltip tooltip-neutral font-normal border-sky-600 border-r-0'
            data-tip={paused ? 'Resume Timer' : 'Pause Timer'}
            aria-label={paused ? 'Resume Timer' : 'Pause Timer'}
            data-shortcut='timer-pause'
            onClick={paused ? onResume : onPause}
          >
            <Icon name={paused ? 'play' : 'pause'} variant='solid' className='size-6 text-sky-600' />
          </button>
        )}
        <button
          className='btn btn-outline join-item tooltip tooltip-neutral font-normal border-sky-600'
          data-tip='Restart Timer'
          aria-label='Restart Timer'
          data-shortcut='timer-restart'
          onClick={() => onRestart()}
        >
          <Icon name='clock' variant='solid' className='size-6 text-sky-600' />
        </button>
        <button
          className='btn btn-outline join-item px-1 border-sky-600 border-l-0'
          aria-label='Custom time'
          popoverTarget={MENU_ID}
          style={{ anchorName: '--restart-timer-menu' } as CSSProperties}
          onClick={() => setValue(String(seconds))}
        >
          <Icon name='chevron-down' className='size-4 text-sky-600' />
        </button>
      </div>
      <form
        id={MENU_ID}
        popover='auto'
        aria-label='Custom time'
        className='dropdown dropdown-top dropdown-end bg-base-100 rounded-box z-10 mb-1 p-3 shadow-lg border border-base-300'
        style={{ positionAnchor: '--restart-timer-menu' } as CSSProperties}
        onSubmit={handleSubmit}
      >
        <div className='join'>
          <label className='input input-sm join-item w-auto gap-1'>
            <input
              type='number'
              className='w-14'
              min={1}
              max={3600}
              step={1}
              required
              aria-label='Seconds'
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
            <span className='opacity-60'>s</span>
          </label>
          <button type='submit' className='btn btn-sm btn-info join-item' disabled={!valid}>
            Start
          </button>
        </div>
      </form>
    </>
  );
};

TimerControls.displayName = 'TimerControls';
