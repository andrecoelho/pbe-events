import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import './GridTable.css';

// Click-to-edit tables, built like the questions (#66) and teams (#67) tables, for the languages, slides and
// permissions pages: every value is plain text, and clicking an editable cell (a td with data-key) edits it in
// place. Tab and Shift+Tab move between cells, Enter finishes (Shift+Enter is a new line in a multiline cell),
// Esc cancels, and the value is saved when the cell closes.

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
