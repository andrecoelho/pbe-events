// The Run page's outline of the event (#24): the title, the slides and every question with its state. Clicking a row
// shows that item on this device only (detached); Show this sends it live. The live row is always highlighted.
import { isInControl, useRunValt } from '@/frontend/app/pages/runs/runValt';
import { Icon } from '@/frontend/components/Icon';
import { isQuestionGraded } from '@/grading';
import type { QuestionPhase } from '@/activeItems';
import type { QuestionType } from '@/types';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useSnapshot } from 'valtio';

const STEP_NAMES: Record<QuestionPhase, string> = { reading: 'Reading', prompt: 'Open', answer: 'Answer' };
const STEPS = ['reading', 'prompt', 'answer'] as const;
const GO_TO_ID = 'RunNavigator__go-to';
// Each question type's badge colour (steel blue, gold, crimson): solid fills far apart in hue and lightness, so the
// types are easy to tell apart (and from the Live badge's green).
const TYPE_COLORS: Record<QuestionType, string> = {
  P: 'bg-blue-800 text-white border-blue-800',
  TF: 'bg-yellow-500 text-yellow-950 border-yellow-700',
  FB: 'bg-rose-800 text-white border-rose-800'
};
// Each step's button colour: a light fill with dark text and a visible border, quieter than the type badges. A
// ring marks the step being viewed (dark) or live (green).
const STEP_COLORS: Record<QuestionPhase, string> = {
  reading: 'bg-sky-100 text-sky-900 border-sky-500',
  prompt: 'bg-orange-100 text-orange-900 border-orange-500',
  answer: 'bg-violet-100 text-violet-900 border-violet-500'
};

// A locked question's Unlock button, in the step buttons' style (the Run page's own Unlock button matches), and the
// grey lock an observer sees (#93).
export const LOCKED_COLOR = 'bg-red-100 text-red-900 border-red-500';
// An unlocked question's Lock button (the Run page's own Lock button matches).
export const UNLOCKED_COLOR = 'bg-amber-100 text-amber-900 border-amber-600';
const LOCKED_COLOR_OBSERVER = 'bg-gray-100 text-gray-800 border-gray-500';

// The first line of a slide or prompt, without Markdown marks (blanks stay), for a one-line excerpt.
// The texts in the outline scroll sideways together (a trackpad, or Shift + wheel), like one column: each row's number,
// type, badges and buttons stay put. The offset is a CSS variable on the list, so scrolling doesn't re-render it.
const TEXT_X = '--outline-text-x';

const scrollTextsTogether = (list: HTMLElement, event: WheelEvent) => {
  const delta = event.deltaX !== 0 ? event.deltaX : event.shiftKey ? event.deltaY : 0;

  if (delta === 0) {
    return;
  }

  // Keep the page (and the browser's swipe back) from taking the sideways scroll.
  event.preventDefault();

  let max = 0;

  for (const text of list.querySelectorAll<HTMLElement>('[data-outline-text]')) {
    max = Math.max(max, text.scrollWidth - (text.parentElement?.clientWidth ?? 0));
  }

  const offset = Math.min(Math.max(Number(list.dataset.textX ?? 0) + delta, 0), max);

  list.dataset.textX = String(offset);
  list.style.setProperty(TEXT_X, `${-offset}px`);
};

const excerpt = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/[#*>`]/g, '').trim())
    .find((line) => line.length > 0) ?? '';

// `alignTo` is the column beside it (the screen and the teams): next to it, the outline ends no lower than its bottom
// and its list scrolls.
export const RunNavigator = ({ alignTo }: { alignTo: RefObject<HTMLElement | null> }) => {
  const navRef = useRef<HTMLElement>(null);
  const [maxHeight, setMaxHeight] = useState<number | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    const column = alignTo.current;

    if (!nav || !column) {
      return;
    }

    // Beside the column, the two tops line up; above it (a narrow window), there's nothing to align with.
    const update = () => {
      const navBox = nav.getBoundingClientRect();
      const columnBox = column.getBoundingClientRect();
      const beside = Math.abs(navBox.top - columnBox.top) < 2 && navBox.right <= columnBox.left;

      setMaxHeight(beside ? Math.round(columnBox.bottom - navBox.top) : null);
    };

    const observer = new ResizeObserver(update);

    observer.observe(column);
    observer.observe(nav);
    window.addEventListener('resize', update);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [alignTo]);

  const valt = useRunValt();
  const snap = useSnapshot(valt.store);
  // Open beside the screen on a wide window; on a narrower one it would push the screen down, so it starts closed.
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 102rem)').matches);
  // A native listener: React's wheel listeners are passive, so they can't stop the page scrolling sideways. The list
  // mounts each time the outline opens.
  const listElement = useRef<HTMLUListElement | null>(null);
  const listRef = useCallback((list: HTMLUListElement | null) => {
    listElement.current = list;

    if (!list) {
      return;
    }

    const onWheel = (event: WheelEvent) => scrollTextsTogether(list, event);

    list.addEventListener('wheel', onWheel, { passive: false });

    return () => list.removeEventListener('wheel', onWheel);
  }, []);

  // Keeps the viewed item's row in view (Previous, Next, Go to question), scrolling the list as little as needed.
  const viewedItem = snap.items[snap.currentIndex];
  const viewedRow =
    viewedItem?.type === 'question'
      ? viewedItem.id
      : viewedItem?.type === 'slide'
        ? `slide-${viewedItem.number}`
        : 'title';

  useEffect(() => {
    const list = listElement.current;
    const row = list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(viewedRow)}"]`);

    // Also when the outline opens again.
    if (!open || !list || !row) {
      return;
    }

    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();

    if (rowBox.top < listBox.top) {
      list.scrollTop -= listBox.top - rowBox.top;
    } else if (rowBox.bottom > listBox.bottom) {
      list.scrollTop += rowBox.bottom - listBox.bottom;
    }
  }, [viewedRow, open]);

  const live = snap.run.activeItem;
  const viewed = snap.items[snap.currentIndex];
  const liveQuestionId = live?.type === 'question' ? live.id : null;
  const viewedQuestionId = viewed?.type === 'question' ? viewed.id : null;
  const canControl = snap.connectionState === 'connected' && isInControl(snap);

  // The questions' numbers for Go to question, and which is live or viewed.
  const questionNumbers = snap.items.flatMap((item) =>
    item.type === 'question' && item.phase === 'reading' ? [{ id: item.id, number: item.number }] : []
  );

  const handleGoTo = (number: number) => {
    document.getElementById(GO_TO_ID)?.hidePopover();
    valt.goToQuestion(number);
  };

  const rowClass = (isLive: boolean, isViewed: boolean) =>
    [isViewed ? 'menu-active' : '', isLive && !isViewed ? 'bg-success/15' : ''].join(' ');

  const liveBadge = <span className='badge badge-success badge-xs shrink-0'>Live</span>;

  return (
    <nav
      ref={navRef}
      aria-label='Event outline'
      style={maxHeight === null ? undefined : { maxHeight }}
      className={`card flex flex-col bg-base-100 shadow-md self-start ${open ? 'w-200 min-[102rem]:w-108' : 'w-200 min-[102rem]:w-auto'}`}
    >
      <div
        className={`flex items-center gap-2 p-2 border-b border-base-300 ${open ? 'justify-between pl-4' : 'justify-center'}`}
      >
        {open && (
          <div className='flex items-center gap-2'>
            <span className='text-sm font-semibold'>Event Outline</span>
            {/* Go to question: every question's number in columns of ten, like a date picker. */}
            <button
              className='btn btn-sm btn-outline'
              popoverTarget={GO_TO_ID}
              style={{ anchorName: '--outline-go-to' } as CSSProperties}
            >
              Go to question
              <Icon name='chevron-down' className='size-3' />
            </button>
            <div
              id={GO_TO_ID}
              popover='auto'
              aria-label='Go to question'
              className='dropdown dropdown-start bg-base-100 rounded-box z-20 mt-1 p-2 shadow-lg border border-base-300'
              style={{ positionAnchor: '--outline-go-to' } as CSSProperties}
            >
              <div className='grid grid-flow-col grid-rows-10 gap-0.5'>
                {questionNumbers.map(({ id, number }) => (
                  <button
                    key={id}
                    className={`btn btn-xs w-9 tabular-nums ${
                      id === liveQuestionId ? 'btn-success' : id === viewedQuestionId ? 'btn-neutral' : 'btn-ghost'
                    }`}
                    aria-label={`Question ${number}`}
                    onClick={() => handleGoTo(number)}
                  >
                    {number}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        <button
          className='btn btn-ghost btn-sm btn-square'
          aria-expanded={open}
          aria-label={open ? 'Hide the outline' : 'Show the outline'}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'chevron-left' : 'bars-3'} className='size-4' />
        </button>
      </div>

      {open && (
        <>
          {/* Which steps Previous and Next stop at while browsing (#24); the title and slides always count. */}
          <div className='flex items-center gap-1 px-4 py-2 border-b border-base-300 text-xs'>
            <span className='mr-1 opacity-70'>Previous / Next while browsing:</span>
            {STEPS.map((phase) => {
              const on = snap.browseSteps.includes(phase);

              return (
                <button
                  key={phase}
                  className={`btn btn-xs rounded-full ${on ? STEP_COLORS[phase] : 'btn-ghost border-base-300 opacity-60'}`}
                  aria-pressed={on}
                  title={on && snap.browseSteps.length === 1 ? 'At least one step stays on' : undefined}
                  onClick={() => valt.toggleBrowseStep(phase)}
                >
                  {STEP_NAMES[phase]}
                </button>
              );
            })}
          </div>

          <ul
            ref={listRef}
            className={`menu menu-sm w-full min-h-0 flex-1 overflow-y-auto flex-nowrap ${maxHeight === null ? 'max-h-[70vh]' : ''}`}
          >
            {snap.items.map((item, index) => {
              const isViewed = index === snap.currentIndex;

              if (item.type === 'title') {
                const isLive = live?.type === 'title';

                return (
                  <li key='title' data-row='title'>
                    <button
                      className={`flex gap-2 cursor-pointer ${rowClass(isLive, isViewed)}`}
                      onClick={() => valt.view(index)}
                    >
                      <span className='flex w-14 shrink-0 items-center gap-2'>Title</span>
                      {isLive && liveBadge}
                    </button>
                  </li>
                );
              }

              if (item.type === 'slide') {
                const isLive = live?.type === 'slide' && live.number === item.number;

                return (
                  <li key={`slide-${item.number}`} data-row={`slide-${item.number}`}>
                    <button
                      className={`flex gap-2 cursor-pointer ${rowClass(isLive, isViewed)}`}
                      onClick={() => valt.view(index)}
                    >
                      <span className='flex w-14 shrink-0 items-center gap-2'>Slide {item.number}</span>
                      {isLive && liveBadge}
                      <span className='flex-1 min-w-0 overflow-hidden whitespace-nowrap opacity-60'>
                        <span data-outline-text className='inline-block translate-x-(--outline-text-x)'>
                          {excerpt(item.content)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              }

              // One row per question, at its reading step; its step buttons pick a later step.
              if (item.phase !== 'reading') {
                return null;
              }

              const answerItem = snap.items[index + 2];
              const answers = answerItem?.type === 'question' && answerItem.phase === 'answer' ? answerItem : null;
              const answered = answers
                ? Object.values(answers.answers).filter((answer) => answer.answerId != null).length
                : 0;
              const graded = answers !== null && isQuestionGraded(answers.answers);
              const isLive = liveQuestionId === item.id;
              const isViewedQuestion = viewedQuestionId === item.id;
              const locked = answers?.locked ?? false;
              const hasStatus = graded || answered > 0;
              const canLock = canControl && answers !== null;
              const lockLabel = `${locked ? 'Unlock' : 'Lock'} question ${item.number}`;

              return (
                <li key={item.id} data-row={item.id}>
                  {/* The row's button holds the number, type and text; the text scrolls sideways with every other row's.
                      Its actions float over the right end of the text and take no room. */}
                  <div
                    className={`group flex w-full min-w-0 cursor-pointer items-center gap-1 ${rowClass(isLive, isViewedQuestion)}`}
                    onClick={() => valt.view(index)}
                  >
                    <button className='flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer'>
                      {/* Fixed widths, so every row's text starts in the same column (the live row's Live badge pushes its own along). */}
                      <span className='flex w-14 shrink-0 items-center gap-2'>
                        <span className='w-5 shrink-0 text-right font-semibold tabular-nums'>
                          <span className='sr-only'>Question </span>
                          {item.number}
                        </span>
                        <span className={`badge badge-xs w-7 shrink-0 ${TYPE_COLORS[item.questionType]}`}>
                          {item.questionType}
                        </span>
                      </span>
                      {isLive && liveBadge}
                      <span className='flex-1 min-w-0 overflow-hidden whitespace-nowrap opacity-70'>
                        <span data-outline-text className='inline-block translate-x-(--outline-text-x)'>
                          {excerpt(item.translations[0]?.prompt ?? '')}
                        </span>
                      </span>
                    </button>
                    {hasStatus && (
                      <span className={`flex shrink-0 items-center gap-1 ${locked ? 'mr-4' : ''}`}>
                        {graded && (
                          <span className='shrink-0 text-success' title='Graded'>
                            <Icon name='check' className='size-3' />
                            <span className='sr-only'>graded</span>
                          </span>
                        )}
                        {answered > 0 && (
                          <span className='badge badge-neutral badge-xs shrink-0' title={`${answered} answered`}>
                            {answered}
                            <span className='sr-only'> answered</span>
                          </span>
                        )}
                      </span>
                    )}
                    {/* The row's actions float over its text, flush with the row's right edge (menu-sm rows have 0.625rem
                        of padding), so they line up down the list: the step buttons and Lock while the pointer is on
                        the row, and Unlock always on a locked row (it's the lock indicator too). Only the device in
                        control can lock (#93); the others see it at full contrast. */}
                    <span className='relative -ml-1 w-0 shrink-0 self-stretch'>
                      <span
                        data-outline-actions
                        className='absolute -right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5'
                      >
                        <span className='invisible flex gap-0.5 group-hover:visible group-has-[:focus-visible]:visible'>
                          {STEPS.map((phase, offset) => {
                            const stepIsLive = isLive && live?.type === 'question' && live.phase === phase;
                            const stepIsViewed = snap.currentIndex === index + offset;

                            return (
                              <button
                                key={phase}
                                className={`btn btn-xs btn-square ${STEP_COLORS[phase]} ${
                                  stepIsViewed
                                    ? 'ring-2 ring-base-content ring-offset-1'
                                    : stepIsLive
                                      ? 'ring-2 ring-success ring-offset-1'
                                      : ''
                                }`}
                                title={stepIsLive ? `${STEP_NAMES[phase]} (live)` : STEP_NAMES[phase]}
                                aria-label={`Question ${item.number}: ${STEP_NAMES[phase]}`}
                                aria-pressed={stepIsViewed}
                                onClick={(event) => {
                                  // Not the row's click too, which picks the reading step.
                                  event.stopPropagation();
                                  valt.view(index + offset);
                                }}
                              >
                                {STEP_NAMES[phase][0]}
                              </button>
                            );
                          })}
                        </span>
                        {/* An observer only sees the lock on a locked row, in grey, and can't use it. */}
                        {(canLock || locked) && (
                          <button
                            className={`btn btn-xs btn-square ${
                              !canLock
                                ? `${LOCKED_COLOR_OBSERVER} cursor-default`
                                : locked
                                  ? LOCKED_COLOR
                                  : `invisible ${UNLOCKED_COLOR} group-hover:visible group-has-[:focus-visible]:visible`
                            }`}
                            title={lockLabel}
                            aria-label={lockLabel}
                            aria-disabled={!canLock}
                            onClick={(event) => {
                              event.stopPropagation();

                              if (canLock) {
                                void valt.lockQuestion(item.id, !locked);
                              }
                            }}
                          >
                            <Icon name={locked ? 'lock-closed' : 'lock-open'} className='size-3' />
                          </button>
                        )}
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </nav>
  );
};

RunNavigator.displayName = 'RunNavigator';
