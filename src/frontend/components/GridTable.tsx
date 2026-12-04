import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import './GridTable.css';
import { filterOptions, stepIndex, type SelectOption } from './gridSelect';
import { Icon } from './Icon';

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

  useLayoutEffect(() => {
    const element = ref.current;
    const list = listRef.current;
    const td = element?.closest('td');

    if (!element || !list || !td) {
      return;
    }

    element.textContent = label;
    // All of it, so typing replaces it and narrows the list.
    element.focus();
    placeCaret(element, 'all');

    const place = () => {
      const rect = td.getBoundingClientRect();

      list.style.top = `${rect.bottom}px`;
      list.style.left = `${rect.left}px`;
      list.style.minWidth = `${rect.width}px`;
    };

    place();
    list.showPopover?.();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);

    return () => {
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
    };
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
