// The pause message on the Run page (#25), at the bottom of the settings: what screens show while the event is paused
// (unless a pause slide is on screen), edited in place any time, and its own countdown, started by hand while paused.
// Below it the completion message (#115): what screens show once the event is completed, or the item kept on screen.
// Only the device in control (#93) changes anything.
import { formatDuration, parseDuration } from '@/frontend/app/pages/questions/questionsGrid';
import { useRunValt } from '@/frontend/app/pages/runs/runValt';
import { CellEditor, type Caret } from '@/frontend/components/GridTable';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import type { MessageResult } from '@/frontend/components/WebSocketManager';
import { MAX_PAUSE_SECONDS } from '@/types';
import { useState, type FormEvent } from 'react';
import { useSnapshot } from 'valtio';

// Icon buttons like the events list's: a light background and a darker icon on hover.
const ICON_BUTTON =
  'btn btn-ghost btn-xs btn-square size-7 hover:bg-base-content/5 hover:border-transparent [&:hover>svg]:brightness-75 disabled:bg-transparent disabled:opacity-35';

const showError = (result: MessageResult) => {
  if (!result.ok) {
    toast.show({ message: result.error, type: 'error', persist: true });
  }
};

export const PauseMessagePane = ({ readOnly }: { readOnly: boolean }) => {
  const valt = useRunValt();
  const snap = useSnapshot(valt.store);
  const { pause, activeItem, status } = snap.run;
  const message = snap.settings.pauseMessage;
  const onScreen = status === 'paused' && (activeItem?.type !== 'pause' || pause.replaced);

  return (
    <div className='border-t border-base-300 pt-2'>
      <div className='flex items-center justify-between mb-1'>
        <h3 className='text-xs uppercase tracking-wide opacity-60'>Pause message</h3>
        {onScreen && <span className='badge badge-warning badge-xs'>On screen</span>}
      </div>
      <MessageEditor key={message} setting='pauseMessage' label='Pause message' message={message} readOnly={readOnly} />
      {/* An observing device (#93) only sees the message. */}
      {!readOnly && (
        <TimerRow
          saved={snap.settings.pauseCountdown}
          endsAt={pause.endsAt}
          pausedMs={pause.pausedMs}
          canStart={onScreen}
        />
      )}
    </div>
  );
};

PauseMessagePane.displayName = 'PauseMessagePane';

// The completion message (#115): shown on every screen once the event is completed, or (off) the item on screen stays.
export const CompletionMessagePane = ({ readOnly }: { readOnly: boolean }) => {
  const valt = useRunValt();
  const snap = useSnapshot(valt.store);
  const { completionMessage: message, showCompletionMessage: show } = snap.settings;
  const onScreen = snap.run.status === 'completed' && show;

  return (
    <div className='border-t border-base-300 pt-2'>
      <div className='flex items-center gap-2 mb-1'>
        <h3 className='text-xs uppercase tracking-wide opacity-60 flex-1'>Completion message</h3>
        {onScreen && <span className='badge badge-warning badge-xs'>On screen</span>}
        <input
          type='checkbox'
          className='toggle toggle-sm toggle-primary'
          checked={show}
          disabled={readOnly}
          aria-label='Show the completion message when the event is completed'
          title='When the event is completed, every screen shows this message. Off: the slide on screen stays.'
          onChange={async (event) =>
            showError(await valt.updateSettings({ showCompletionMessage: event.target.checked }))
          }
        />
      </div>
      <MessageEditor
        key={message}
        setting='completionMessage'
        label='Completion message'
        message={message}
        readOnly={readOnly}
      />
    </div>
  );
};

CompletionMessagePane.displayName = 'CompletionMessagePane';

// Edited in place, like a questions table cell: Enter or leaving it saves (Shift+Enter is a new line), Esc cancels.
// Every screen shows the saved message at once.
const MessageEditor = ({
  setting,
  label,
  message,
  readOnly
}: {
  setting: 'pauseMessage' | 'completionMessage';
  label: string;
  message: string;
  readOnly: boolean;
}) => {
  const valt = useRunValt();
  // Where it was clicked, for the caret; null while not editing.
  const [caret, setCaret] = useState<Caret | null>(null);

  const save = async (text: string) => {
    const value = text.trim();

    if (value && value !== message) {
      showError(await valt.updateSettings({ [setting]: value }));
    }
  };

  const box = 'text-sm whitespace-pre-wrap py-1 px-2 rounded';

  if (readOnly) {
    // The same box in gray: not editable from here.
    return <p className={`${box} bg-gray-100 ring-1 ring-gray-300 text-gray-500`}>{message}</p>;
  }

  return (
    <div
      className={`${box} cursor-text ${caret ? 'shadow-[inset_0_0_0_2px_var(--color-primary)] bg-base-100' : 'bg-amber-50 ring-1 ring-amber-200 hover:bg-amber-100'}`}
      title={caret ? undefined : 'Click to edit'}
      aria-label={caret ? undefined : `${label}, click to edit`}
      onClick={(event) => caret || setCaret({ x: event.clientX, y: event.clientY })}
    >
      {caret ? (
        <CellEditor
          text={message}
          caret={caret}
          multiline
          onDone={(text) => void save(text)}
          onClose={() => setCaret(null)}
          onMove={() => setCaret(null)}
        />
      ) : (
        message
      )}
    </div>
  );
};

// The pause message's countdown: one m:ss field, then a start / pause / resume toggle and remove. It runs only while
// the event is paused with the message on screen. The field keeps its value (#115): a valid value is saved with the
// run's settings when the field is left or the countdown starts, so it's there after a reload and on other hosts.
// A saved value from elsewhere replaces the field's text in place: remounting the row instead would swap the buttons
// out under a click that blurred the field (its save came back between mousedown and mouseup, losing the click).
const TimerRow = ({
  saved,
  endsAt,
  pausedMs,
  canStart
}: {
  saved: number;
  endsAt: number | null;
  pausedMs: number | null;
  canStart: boolean;
}) => {
  const valt = useRunValt();
  const [text, setText] = useState(formatDuration(saved));
  const [shown, setShown] = useState(saved);

  if (saved !== shown) {
    setShown(saved);
    setText(formatDuration(saved));
  }

  const seconds = parseDuration(text);
  const valid = seconds !== null && seconds >= 1 && seconds <= MAX_PAUSE_SECONDS;
  const why = canStart ? undefined : 'Starts while the event is paused with this message on screen';
  const running = endsAt !== null;
  const paused = pausedMs !== null;
  const toggle = running ? 'Pause countdown' : paused ? 'Resume countdown' : 'Start countdown';

  const save = async () => {
    if (valid && seconds !== saved) {
      showError(await valt.updateSettings({ pauseCountdown: seconds }));
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!canStart) {
      return;
    }

    if (running) {
      showError(await valt.pausePauseTimer());
    } else if (paused) {
      showError(await valt.resumePauseTimer());
    } else if (valid) {
      await save();
      showError(await valt.startPauseTimer(seconds));
    }
  };

  return (
    <form className='flex items-center gap-1 mt-0.5' onSubmit={handleSubmit}>
      <span className='text-sm mr-1 min-[75rem]:flex-1'>Countdown</span>
      <>
        <input
          className={`input input-xs h-6 w-16 text-center font-mono ${text && !valid ? 'input-error' : ''}`}
          inputMode='numeric'
          placeholder='m:ss'
          aria-label='Countdown, minutes and seconds'
          title='Minutes and seconds, like 5:00'
          value={text}
          onChange={(event) => setText(event.target.value.trim())}
          onBlur={() => void save()}
        />
        {/* Side by side with no gap: the icons sit as far apart as the first does from the field. */}
        <div className='flex ml-1.5'>
          <span className='tooltip' data-tip={why ?? toggle}>
            <button
              type='submit'
              className={ICON_BUTTON}
              aria-label={toggle}
              disabled={!canStart || (!running && !paused && !valid)}
            >
              <Icon
                name={running ? 'pause' : 'play'}
                variant='solid'
                className={`size-5 ${running ? 'text-sky-600' : 'text-green-600'}`}
              />
            </button>
          </span>
          <span
            className='tooltip'
            data-tip={!running && !paused ? 'No countdown to remove' : canStart ? 'Remove countdown' : why}
          >
            <button
              type='button'
              className={ICON_BUTTON}
              aria-label='Remove countdown'
              disabled={(!running && !paused) || !canStart}
              onClick={async () => showError(await valt.removePauseTimer())}
            >
              <Icon name='x-mark' className='size-5 text-red-600' />
            </button>
          </span>
        </div>
      </>
    </form>
  );
};

// Over the screen's bottom right corner while the event is paused on a pause slide (#25): shows the pause message
// instead, for a break that needs other words, without going on to the next item.
export const ReplacePauseSlideButton = () => {
  const valt = useRunValt();

  return (
    <button
      className='btn btn-sm btn-warning absolute bottom-4 right-4 z-10 shadow-md'
      onClick={async () => showError(await valt.replacePauseSlide())}
    >
      Replace with pause message
    </button>
  );
};
