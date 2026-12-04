// Every question's number in columns of ten, like a date picker: the Run page's Go to question (#24) picks one, and a
// judge's Questions cell on the Permissions page (#28) picks many: a click toggles a question, and dragging from one
// to another selects (or, starting on a selected one, unselects) every question between them.
import { useEffect, useRef, useState } from 'react';

type PickerQuestion = { id: string; number: number };

// A number that isn't picked (or live, or viewed): a distinct button, outlined in the primary colour on hover.
export const IDLE = 'bg-base-100 border-base-content/25 shadow-xs hover:border-primary hover:bg-primary/10';

type Props = {
  questions: readonly PickerQuestion[];
} & (
  | {
      // One question: the button's classes (live, viewed, …) and what a click does.
      buttonClass: (question: PickerQuestion) => string;
      onPick: (question: PickerQuestion) => void;
      selected?: never;
      onChange?: never;
    }
  | {
      // Many: the numbers selected, and the new selection after a click or a drag.
      selected: ReadonlySet<number>;
      onChange: (selected: Set<number>) => void;
      buttonClass?: never;
      onPick?: never;
    }
);

type Drag = { from: number; to: number; select: boolean };

export const QuestionPicker = ({ questions, buttonClass, onPick, selected, onChange }: Props) => {
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const listeners = useRef<AbortController | null>(null);

  useEffect(() => () => listeners.current?.abort(), []);
  const multi = selected !== undefined;

  // The selection with the drag so far applied: every question from where it started to where the pointer is.
  const shown = (current: Drag | null) => {
    if (!multi || !current) {
      return selected;
    }

    const next = new Set(selected);
    const [low, high] = current.from <= current.to ? [current.from, current.to] : [current.to, current.from];

    for (const index of questions.keys()) {
      if (index >= low && index <= high) {
        const number = questions[index]!.number;

        if (current.select) {
          next.add(number);
        } else {
          next.delete(number);
        }
      }
    }

    return next;
  };

  const indexAt = (x: number, y: number) => {
    const button = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-picker-index]');

    return button ? Number(button.dataset.pickerIndex) : null;
  };

  const update = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const handlePointerDown = (e: React.PointerEvent, index: number) => {
    if (!multi || e.button !== 0) {
      return;
    }

    // Keeps the focus where it is (the cell being edited) and stops the text selection a drag would make.
    e.preventDefault();
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    // One drag at a time: a drag whose release never came is dropped.
    listeners.current?.abort();

    const controller = new AbortController();
    const started = { from: index, to: index, select: !selected.has(questions[index]!.number) };

    listeners.current = controller;
    update(started);

    const move = (event: PointerEvent) => {
      const at = indexAt(event.clientX, event.clientY);

      if (at !== null && dragRef.current && at !== dragRef.current.to) {
        update({ ...dragRef.current, to: at });
      }
    };
    const up = (event: PointerEvent) => {
      controller.abort();
      move(event);

      const result = shown(dragRef.current ?? started);

      update(null);

      if (result && event.type === 'pointerup') {
        onChange(new Set(result));
      }
    };

    addEventListener('pointermove', move, { signal: controller.signal });
    addEventListener('pointerup', up, { signal: controller.signal });
    addEventListener('pointercancel', up, { signal: controller.signal });
  };

  // The keyboard (Enter or Space on a focused number): pointer clicks are handled on pointerdown.
  const handleClick = (e: React.MouseEvent, question: PickerQuestion) => {
    if (!multi) {
      onPick(question);
    } else if (e.detail === 0) {
      const next = new Set(selected);

      if (next.has(question.number)) {
        next.delete(question.number);
      } else {
        next.add(question.number);
      }

      onChange(next);
    }
  };

  const current = shown(drag);

  return (
    <div
      className={`grid grid-flow-col gap-1 ${multi ? 'select-none touch-none' : ''}`}
      // Columns of ten, or one shorter column for fewer questions.
      style={{ gridTemplateRows: `repeat(${Math.max(1, Math.min(10, questions.length))}, auto)` }}
    >
      {questions.map((question, index) => {
        const on = current?.has(question.number) ?? false;

        return (
          <button
            key={question.id}
            type='button'
            data-picker-index={index}
            className={`btn btn-xs w-9 tabular-nums ${
              // Picking many: every number a distinct button, the picked ones filled.
              multi ? (on ? 'btn-primary' : IDLE) : buttonClass(question)
            }`}
            aria-label={`Question ${question.number}`}
            aria-pressed={multi ? on : undefined}
            onMouseDown={multi ? (e) => e.preventDefault() : undefined}
            onPointerDown={(e) => handlePointerDown(e, index)}
            onClick={(e) => handleClick(e, question)}
          >
            {question.number}
          </button>
        );
      })}
    </div>
  );
};

QuestionPicker.displayName = 'QuestionPicker';
