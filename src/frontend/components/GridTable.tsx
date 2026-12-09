import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import './GridTable.css';
import { filterOptions, stepIndex, type SelectOption } from './gridSelect';
import { Icon } from './Icon';
import { QuestionPicker } from './QuestionPicker';
import { parseQuestionSet, questionSetFromNumbers, questionsInSet } from '@/judgeAssignments';

// Click-to-edit tables, built like the questions (#66) and teams (#67) tables, for the languages and
// permissions pages: every value is plain text, and clicking an editable cell (a td with data-key) edits it in
// place. Tab and Shift+Tab move between cells, Enter finishes (Shift+Enter is a new line in a multiline cell),
// Esc cancels, and the value is saved when the cell closes. Cells with fixed choices use CellSelect instead (#101).

export type Caret = { x: number; y: number } | 'all';

export interface Editing {
  key: string;
  caret: Caret;
}

function placeCaret(element: HTMLElement, caret: Caret) {
  const selection = getSelection();
  let range: Range | null = null;

  if (caret !== 'all') {
    const position = document.caretPositionFromPoint?.(caret.x, caret.y);

    if (position && element.contains(position.offsetNode)) {
      range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
    }
  }

  if (!range) {
    range = document.createRange();
    range.selectNodeContents(element);

    if (caret !== 'all') {
      range.collapse(false);
    }
  }

  selection?.removeAllRanges();
  selection?.addRange(range);
}

interface EditorProps {
  text: string;
  caret: Caret;
  placeholder?: string;
  // Shift+Enter adds a line, and pasted line breaks are kept.
  multiline?: boolean;
  onDone: (text: string) => void;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
  // Sees pasted text first; returning true takes the paste over (a block spread across cells, say), and the
  // edit is cancelled.
  onPaste?: (text: string) => boolean;
}

// The one editable cell. It's given its text once and then left to the browser, so React never rewrites what's
// being typed; the value is saved when it closes, unless Esc cancelled it.
export const CellEditor = ({ text, caret, placeholder, multiline, onDone, onClose, onMove, onPaste }: EditorProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const done = useRef(onDone);
  useLayoutEffect(() => {
    done.current = onDone;
  });

  useLayoutEffect(() => {
    const element = ref.current;

    if (!element) {
      return;
    }

    element.textContent = text;
    element.focus();
    placeCaret(element, caret);

    return () => {
      if (!cancelled.current) {
        done.current(element.innerText);
      }
    };
    // Mounted once per edit: later renders must not touch the text being typed.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      onMove(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter' && !(multiline && e.shiftKey)) {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelled.current = true;
      onClose();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const pasted = e.clipboardData.getData('text/plain');

    if (onPaste?.(pasted)) {
      e.preventDefault();
      cancelled.current = true;
    } else if (!multiline) {
      // One line, as plain text.
      e.preventDefault();
      document.execCommand('insertText', false, pasted.replace(/\s+/g, ' ').trim());
    }
  };

  return (
    <div
      ref={ref}
      contentEditable='plaintext-only'
      suppressContentEditableWarning
      className='GridTableEditor'
      data-placeholder={placeholder}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={onClose}
    />
  );
};

interface SelectProps<T extends string> {
  options: readonly SelectOption<T>[];
  value: T;
  onPick: (value: T) => void;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
  // Reads one pasted value (a code or a label); null when it isn't one.
  parse: (text: string) => T | null;
  // As in CellEditor: a block pasted across cells.
  onPaste?: (text: string) => boolean;
}

// A cell with fixed choices (#101): edited like any other cell, with its options in a list under it. Typing
// narrows the list, the arrows move through it, Enter or Tab picks (Tab also moves on), and Esc closes without
// changing. The list sits in the top layer, so the table's scrolling and pinned header don't clip it.
export const CellSelect = <T extends string>({
  options,
  value,
  onPick,
  onClose,
  onMove,
  parse,
  onPaste
}: SelectProps<T>) => {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const label = options.find((option) => option.value === value)?.label ?? '';
  // Until something's typed, the cell shows its value and the list shows every option.
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed === null ? [...options] : filterOptions(options, typed);
  const [active, setActive] = useState(() => options.findIndex((option) => option.value === value));
  usePopoverUnderCell(ref, listRef, shown.length);

  useLayoutEffect(() => {
    const element = ref.current;

    if (!element) {
      return;
    }

    element.textContent = label;
    // All of it, so typing replaces it and narrows the list.
    element.focus();
    placeCaret(element, 'all');

    // Mounted once per edit: later renders must not touch the text being typed.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);

  const pick = (option: SelectOption<T> | undefined) => {
    if (option && option.value !== value) {
      onPick(option.value);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((index) => stepIndex(index, e.key === 'ArrowDown' ? 1 : -1, shown.length));
    } else if (e.key === 'Tab') {
      e.preventDefault();
      pick(shown[active]);
      onMove(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(shown[active]);
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    const text = e.currentTarget.innerText;

    setTyped(text);
    setActive(filterOptions(options, text).length > 0 ? 0 : -1);
  };

  // A pasted code or label picks it; a block spread across cells goes to the table.
  const handlePaste = (e: React.ClipboardEvent) => {
    const pasted = e.clipboardData.getData('text/plain');

    if (onPaste?.(pasted)) {
      e.preventDefault();
      return;
    }

    const parsed = parse(pasted);

    e.preventDefault();

    if (parsed) {
      pick(options.find((option) => option.value === parsed));
      onClose();
    } else {
      document.execCommand('insertText', false, pasted.replace(/\s+/g, ' ').trim());
    }
  };

  return (
    <>
      <div
        ref={ref}
        contentEditable='plaintext-only'
        suppressContentEditableWarning
        className='GridTableEditor'
        role='combobox'
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        aria-autocomplete='list'
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={onClose}
      />
      <ul
        ref={listRef}
        id={`${id}-list`}
        popover='manual'
        role='listbox'
        className='GridTableSelectList menu menu-sm bg-base-100 rounded-box shadow-lg'
      >
        {shown.length === 0 && <li className='menu-disabled px-3 py-1.5 text-sm'>No match</li>}
        {shown.map((option, index) => (
          <li key={option.value} role='presentation'>
            <button
              type='button'
              id={`${id}-${index}`}
              role='option'
              aria-selected={index === active}
              tabIndex={-1}
              className={index === active ? 'menu-active' : ''}
              // Keeps the focus (and the cell open) until the pick.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => {
                pick(option);
                onClose();
              }}
            >
              <Icon name='check' className={`size-3.5 ${option.value === value ? '' : 'invisible'}`} />
              {option.label}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
};

// A color cell (#8): a small swatch, with the browser's own color picker. The input is always there (so closing
// the cell never closes an open picker) but takes no clicks: editing the cell, by a click or by Tab, opens the
// picker, and the color is saved once the picker closes on it. While open, Tab moves on and Esc closes the cell.
export const CellColor = ({
  value,
  label,
  preview,
  editing,
  onPick,
  onClose,
  onMove
}: {
  value: string;
  label: string;
  // What the cell shows in the color (a language's badge, say), instead of a plain swatch. Follows the picker live.
  preview?: (color: string) => React.ReactNode;
  editing: Editing | null;
  onPick: (color: string) => void;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
}) => {
  const ref = useRef<HTMLInputElement>(null);
  // What the picker shows while it's open, before it's saved.
  const [shown, setShown] = useState(value);
  const pick = useRef(onPick);

  useLayoutEffect(() => {
    pick.current = onPick;
  });

  useLayoutEffect(() => setShown(value), [value]);

  // Saved on change (the picker closing on a color), not on every input while it's open.
  useLayoutEffect(() => {
    const input = ref.current;
    const handleChange = () => pick.current(input!.value);

    input?.addEventListener('change', handleChange);

    return () => input?.removeEventListener('change', handleChange);
  }, []);

  // Each new edit of this cell (a click or a Tab onto it) focuses the input and opens the picker.
  useLayoutEffect(() => {
    const input = ref.current;

    if (!editing || !input) {
      return;
    }

    input.focus();

    try {
      input.showPicker();
    } catch {
      // Not allowed here (no user gesture) or not supported: Enter or Space opens it.
    }
  }, [editing]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      onMove(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      ref.current?.blur();
    }
  };

  return (
    <span
      className={`GridTableColor ${preview ? '' : 'GridTableColor--swatch'}`}
      style={preview ? undefined : { backgroundColor: shown }}
    >
      {preview?.(shown)}
      <input
        ref={ref}
        type='color'
        value={shown}
        aria-label={label}
        tabIndex={-1}
        onChange={(e) => setShown(e.currentTarget.value)}
        onKeyDown={handleKeyDown}
        onBlur={onClose}
      />
    </span>
  );
};

// Which cell is being edited, for a table whose editable cells carry data-key. `onPastEnd` runs when Tab leaves
// the last cell (to add a row, say) and may return the key of the cell to edit next.
export function useGridEditing(
  tableRef: RefObject<HTMLTableElement | null>,
  onPastEnd?: () => Promise<string | null | undefined>
) {
  const [editing, setEditing] = useState<Editing | null>(null);

  // A click that didn't select anything edits the cell, with the caret where it was clicked.
  const handleMouseUp = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const td = target.closest<HTMLElement>('td[data-key]');

    if (e.button !== 0 || !td || target.closest('button, a, [contenteditable]')) {
      return;
    }

    const caret = { x: e.clientX, y: e.clientY };

    setTimeout(() => {
      if (getSelection()?.isCollapsed !== false && td.dataset.key) {
        setEditing({ key: td.dataset.key, caret });
      }
    });
  };

  // Tab and Shift+Tab, in reading order.
  const move = async (step: 1 | -1) => {
    const keys = [...(tableRef.current?.querySelectorAll<HTMLElement>('td[data-key]') ?? [])].map(
      (td) => td.dataset.key ?? ''
    );
    const next = keys[keys.indexOf(editing?.key ?? '') + step];

    if (next) {
      setEditing({ key: next, caret: 'all' });
      return;
    }

    setEditing(null);

    if (step === 1 && onPastEnd) {
      const key = await onPastEnd();

      if (key) {
        setEditing({ key, caret: 'all' });
      }
    }
  };

  // Closes the editor, unless another cell's has opened since.
  const close = (key: string) => setEditing((current) => (current?.key === key ? null : current));

  return { editing, setEditing, handleMouseUp, move, close };
}

// Keeps a popover list right under the cell being edited (above it near the bottom of the window), as the page
// scrolls or resizes, and when `size` (how many options it shows) changes.
function usePopoverUnderCell(
  ref: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  size?: number
) {
  const placeList = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    placeList.current?.();
    // The list's size changes its height, so where it fits.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [size]);

  useLayoutEffect(() => {
    const td = ref.current?.closest('td');
    const list = listRef.current;

    if (!td || !list) {
      return;
    }

    // Under the cell, or above it when it doesn't fit below and there's more room above (the last rows); scrolling
    // when it fits neither way.
    const place = () => {
      const rect = td.getBoundingClientRect();
      const gap = 2;
      const edge = 8;
      const below = innerHeight - rect.bottom - gap - edge;
      const above = rect.top - gap - edge;

      list.style.maxHeight = 'none';

      const height = list.offsetHeight;
      const up = height > below && above > below;
      const room = Math.max(0, up ? above : below);

      list.style.maxHeight = `${room}px`;
      list.style.top = `${up ? rect.top - gap - Math.min(height, room) : rect.bottom + gap}px`;
      list.style.left = `${rect.left}px`;
      list.style.minWidth = `${rect.width}px`;
    };

    placeList.current = place;
    list.showPopover?.();
    place();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);

    return () => {
      placeList.current = null;
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);
}

interface MultiSelectProps<T extends string> {
  options: readonly SelectOption<T>[];
  values: readonly T[];
  placeholder?: string;
  // The ticked values as the cell shows them when closed; shown above the filter while it's open, so ticks show at once.
  renderValues?: (values: T[]) => React.ReactNode;
  // The ticked values, when the cell closes with a change.
  onDone: (values: T[]) => void;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
}

// A cell that picks any number of choices (#28, built on #101's CellSelect): its list opens under it, typing
// filters it, the arrows move, Space or a click ticks, and Enter, Tab or Esc close it, keeping the ticks.
export const CellMultiSelect = <T extends string>({
  options,
  values,
  placeholder,
  renderValues,
  onDone,
  onClose,
  onMove
}: MultiSelectProps<T>) => {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [typed, setTyped] = useState('');
  const [ticked, setTicked] = useState<ReadonlySet<T>>(() => new Set(values));
  const [active, setActive] = useState(0);
  const shown = filterOptions(options, typed);
  const latest = useRef({ ticked, onDone });
  useLayoutEffect(() => {
    latest.current = { ticked, onDone };
  });

  usePopoverUnderCell(ref, listRef);

  useLayoutEffect(() => {
    const element = ref.current;

    element?.focus();

    // Saved as the cell closes, in the options' order.
    return () => {
      const now = latest.current.ticked;

      if (now.size !== values.length || values.some((value) => !now.has(value))) {
        latest.current.onDone(options.filter((option) => now.has(option.value)).map((option) => option.value));
      }
    };
    // Mounted once per edit.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);

  const toggle = (option: SelectOption<T> | undefined) => {
    if (!option) {
      return;
    }

    setTicked((current) => {
      const next = new Set(current);

      if (next.has(option.value)) {
        next.delete(option.value);
      } else {
        next.add(option.value);
      }

      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((index) => stepIndex(index, e.key === 'ArrowDown' ? 1 : -1, shown.length));
    } else if (e.key === ' ') {
      e.preventDefault();
      toggle(shown[active]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onMove(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    setTyped(e.currentTarget.innerText);
    setActive(0);
  };

  const tickedValues = options.filter((option) => ticked.has(option.value)).map((option) => option.value);

  return (
    <>
      {renderValues && tickedValues.length > 0 && <div className='mb-1'>{renderValues(tickedValues)}</div>}
      <div
        ref={ref}
        contentEditable='plaintext-only'
        suppressContentEditableWarning
        className='GridTableEditor'
        data-placeholder={placeholder ?? 'Type to filter'}
        role='combobox'
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={shown.length > 0 ? `${id}-${active}` : undefined}
        aria-autocomplete='list'
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' '));
        }}
        onBlur={onClose}
      />
      <ul
        ref={listRef}
        id={`${id}-list`}
        popover='manual'
        role='listbox'
        aria-multiselectable
        className='GridTableSelectList menu menu-sm bg-base-100 rounded-box shadow-lg max-h-80 overflow-y-auto'
      >
        {shown.length === 0 && <li className='menu-disabled px-3 py-1.5 text-sm'>No match</li>}
        {shown.map((option, index) => (
          <li key={option.value} role='presentation'>
            <button
              type='button'
              id={`${id}-${index}`}
              role='option'
              aria-selected={ticked.has(option.value)}
              tabIndex={-1}
              className={index === active ? 'menu-active' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => toggle(option)}
            >
              <input
                type='checkbox'
                tabIndex={-1}
                readOnly
                checked={ticked.has(option.value)}
                className='checkbox checkbox-xs pointer-events-none'
              />
              {option.label}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
};

interface QuestionSetProps {
  text: string;
  // The event's questions, in number order.
  questions: readonly { id: string; number: number }[];
  onDone: (text: string) => void;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
}

// A judge's Questions cell (#28): a question set typed as text ("1–10, 15, 2/5, odd"), with the question picker
// under it. What's typed is read as it's typed and shown in the picker (or flagged when it can't be read); clicking
// or dragging in the picker writes the set back as ranges. Saved when the cell closes, unless Esc cancelled it.
export const CellQuestionSet = ({ text, questions, onDone, onClose, onMove }: QuestionSetProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  const done = useRef(onDone);
  const numbers = questions.map((question) => question.number);
  const read = (value: string) => {
    const parsed = parseQuestionSet(value, numbers);

    return parsed.ok
      ? // Nothing typed is every question, but the picker starts empty, so picking adds to it.
        {
          selected: new Set(parsed.terms.length === 0 ? [] : questionsInSet(parsed.terms, numbers)),
          error: null,
          empty: parsed.terms.length === 0
        }
      : { selected: null, error: parsed.error, empty: false };
  };
  const [state, setState] = useState(() => read(text));
  // The last set that could be read, kept in the picker while the text can't be.
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => state.selected ?? new Set());
  useLayoutEffect(() => {
    done.current = onDone;
  });

  usePopoverUnderCell(ref, listRef);

  useLayoutEffect(() => {
    const element = ref.current;

    if (!element) {
      return;
    }

    element.textContent = text;
    element.focus();
    placeCaret(element, 'all');

    return () => {
      if (!cancelled.current) {
        done.current(element.innerText);
      }
    };
    // Mounted once per edit.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    const next = read(e.currentTarget.innerText);

    setState(next);

    if (next.selected) {
      setSelected(next.selected);
    }
  };

  const handlePick = (picked: Set<number>) => {
    const element = ref.current;
    const value = questionSetFromNumbers([...picked], numbers);

    if (element) {
      element.textContent = value;

      // The caret at the end.
      const range = document.createRange();

      range.selectNodeContents(element);
      range.collapse(false);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }

    setSelected(picked);
    setState(read(value));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      onMove(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelled.current = true;
      onClose();
    }
  };

  return (
    <>
      <div
        ref={ref}
        contentEditable='plaintext-only'
        suppressContentEditableWarning
        className='GridTableEditor'
        data-placeholder='All questions'
        aria-label='Questions'
        aria-invalid={state.error !== null}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' '));
        }}
        onBlur={onClose}
      />
      <div
        ref={listRef}
        popover='manual'
        className='GridTableSelectList bg-base-100 rounded-box shadow-lg p-2'
        onMouseDown={(e) => e.preventDefault()}
      >
        {/* What's picked (in bold) or why the text can't be read, then always how to write a set. */}
        <div className='text-xs mb-2 max-w-72 text-base-content/70'>
          <p role='status' className={`font-semibold ${state.error ? 'text-error' : 'text-base-content'}`}>
            {state.error ??
              (state.empty ? 'All questions' : `${selected.size} ${selected.size === 1 ? 'question' : 'questions'}`)}
          </p>
          <p>Type 1–10, 15, 2/5 (every 5th from 2) or odd, or pick below; drag to pick many.</p>
        </div>
        <QuestionPicker questions={questions} selected={selected} onChange={handlePick} />
      </div>
    </>
  );
};
