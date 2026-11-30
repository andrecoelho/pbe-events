import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import {
  cellText,
  COLUMNS,
  copyRows,
  encodeTsv,
  isBlock,
  isQuestionColumn,
  planPaste,
  QUESTION_COLUMNS,
  type Column,
  type Rect
} from './questionsGrid';
import { fillInTheBlankIssues, useQuestionsValt, type Question } from './questionsValt';

// The questions table (#66): every question and language at once, as plain text. Dragging across cells selects
// them (shaded whole, like a spreadsheet) and Cmd+C copies them as rows; clicking a cell edits just that cell.
// Tab moves to the next cell, Enter finishes, Esc cancels, and pasting a block spreads it from the cell.

type Caret = { x: number; y: number } | 'all';

interface Editing {
  key: string;
  caret: Caret;
}

const cellKey = (questionId: string, column: Column, language: string) =>
  `${questionId}:${column}:${isQuestionColumn(COLUMNS.indexOf(column)) ? '' : language}`;

const PLACEHOLDERS: Partial<Record<Column, string>> = { prompt: 'Prompt', answer: 'Answer' };

const cellOf = (node: Node | null | undefined) => {
  const element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element | null);

  return element?.closest?.<HTMLTableCellElement>('td[data-c]') ?? null;
};

const rectOf = (a: HTMLElement, b: HTMLElement): Rect => {
  const row = (td: HTMLElement) => Number(td.dataset.r);
  const end = (td: HTMLElement) => row(td) + Number(td.dataset.s) - 1;
  const column = (td: HTMLElement) => Number(td.dataset.c);

  return {
    r0: Math.min(row(a), row(b)),
    r1: Math.max(end(a), end(b)),
    c0: Math.min(column(a), column(b)),
    c1: Math.max(column(a), column(b))
  };
};

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.r0 === b.r0 && a.r1 === b.r1 && a.c0 === b.c0 && a.c1 === b.c1);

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
  onDone: (text: string) => void;
  onClose: () => void;
  onMove: (step: 1 | -1) => void;
  onPasteBlock: (text: string) => void;
}

// The one editable cell. It's given its text once and then left to the browser, so React never rewrites what's
// being typed; the value is saved when it closes, unless Esc cancelled it.
const CellEditor = ({ text, caret, placeholder, onDone, onClose, onMove, onPasteBlock }: EditorProps) => {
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
    } else if (e.key === 'Enter' && !e.shiftKey) {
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

    if (isBlock(pasted)) {
      e.preventDefault();
      cancelled.current = true;
      onPasteBlock(pasted);
    }
  };

  return (
    <div
      ref={ref}
      contentEditable='plaintext-only'
      suppressContentEditableWarning
      className='QuestionsTableEditor'
      data-placeholder={placeholder}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={onClose}
    />
  );
};

export const QuestionsTable = memo(() => {
  const valt = useQuestionsValt();
  const snap = useSnapshot(valt.store);
  const tableRef = useRef<HTMLTableElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);

  const languages = Object.keys(snap.languages);
  const questions = Object.values(snap.questions).sort((a, b) => a.number - b.number);
  const n = languages.length;

  const latest = useRef({ questions, languages, rect });
  useLayoutEffect(() => {
    latest.current = { questions, languages, rect };
  });

  // Shade the cells between where a drag started and where it is, and copy exactly those.
  useEffect(() => {
    const handleSelectionChange = () => {
      const selection = getSelection();
      const table = tableRef.current;
      const a = cellOf(selection?.anchorNode);
      const b = cellOf(selection?.focusNode);
      const multi = selection && !selection.isCollapsed && a && b && a !== b && table?.contains(a) && table.contains(b);
      const next = multi ? rectOf(a, b) : null;

      setRect((previous) => (sameRect(previous, next) ? previous : next));
    };

    const handleCopy = (e: ClipboardEvent) => {
      const { rect: selected, questions: rows, languages: codes } = latest.current;

      if (selected && e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', encodeTsv(copyRows(rows as Question[], codes, selected)));
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('copy', handleCopy);

    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('copy', handleCopy);
    };
  }, []);

  // A click that didn't select anything edits the cell, with the caret where it was clicked.
  const handleMouseUp = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const td = target.closest<HTMLElement>('td[data-key]');

    if (e.button !== 0 || !td || target.closest('button, [contenteditable]')) {
      return;
    }

    const caret = { x: e.clientX, y: e.clientY };

    setTimeout(() => {
      if (getSelection()?.isCollapsed !== false && td.dataset.key) {
        setEditing({ key: td.dataset.key, caret });
      }
    });
  };

  // Tab and Shift+Tab, in reading order. Tab past the last cell adds a question and starts on its prompt.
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

    if (step === 1 && !snap.locked) {
      const result = await valt.addQuestion('P', 1, 30);

      reportFailure(result);

      if (result.ok && languages[0]) {
        setEditing({ key: cellKey(result.id, 'prompt', languages[0]), caret: 'all' });
      }
    }
  };

  const save = async (question: Snapshot<Question>, column: Column, language: string, text: string) => {
    reportFailure(await valt.saveCell(question.id, column, language, text));
  };

  const pasteBlock = async (text: string, row: number, column: number) => {
    setEditing(null);

    const plan = planPaste(text, { row, column }, questions as Question[], languages);

    if (plan.questions.length === 0 && plan.warnings.length === 0) {
      toast.show({ type: 'info', message: 'Nothing to change: the pasted values are already there.' });
      return;
    }
    const result = await valt.applyPaste(plan);

    reportFailure(result);

    if (plan.warnings.length > 0) {
      alertModal.open(`Pasted, with these problems:\n\n${plan.warnings.join('\n')}`);
    } else if (result.ok) {
      const added = plan.newQuestions > 0 ? `, ${plan.newQuestions} of them new` : '';
      const count = plan.questions.length;

      toast.show({
        type: 'success',
        message: `Pasted into ${count} ${count === 1 ? 'question' : 'questions'}${added}.`
      });
    }
  };

  const handleDelete = async (question: Snapshot<Question>) => {
    if (await confirmModal.open(`Delete question ${question.number}? This can’t be undone.`)) {
      reportFailure(await valt.deleteQuestion(question));
    }
  };

  const renderCell = (
    question: Snapshot<Question>,
    questionIndex: number,
    column: Column,
    language: string,
    languageIndex: number
  ) => {
    const c = COLUMNS.indexOf(column);
    const merged = isQuestionColumn(c);
    const row = questionIndex * n + (merged ? 0 : languageIndex);
    const span = merged ? n : 1;
    const key = cellKey(question.id, column, language);
    const text = cellText(question as Question, column, language);
    const editable =
      !snap.locked &&
      column !== 'language' &&
      !(column === 'maxPoints' && question.type === 'FB') &&
      !(column === 'trueFalse' && question.type !== 'TF');
    const selected = !!rect && c >= rect.c0 && c <= rect.c1 && row + span - 1 >= rect.r0 && row <= rect.r1;
    const placeholder =
      column === 'answer' && question.type === 'TF'
        ? 'Clarification'
        : column === 'answer' && question.type === 'FB'
          ? 'part | part'
          : PLACEHOLDERS[column];

    // Fill in the blank checks (#14), as in the editor.
    const issues = question.type === 'FB' ? fillInTheBlankIssues(question) : null;
    const warning =
      column === 'answer'
        ? issues?.problems[language]
        : column === 'prompt' && issues?.mismatch
          ? `The languages have different numbers of blanks (${issues.mismatch}).`
          : undefined;
    const title =
      warning ??
      (column === 'maxPoints' && question.type === 'FB' ? 'Fill in the blank is 1 point per blank' : undefined);

    const classes = [
      merged ? 'merged' : '',
      `col-${column}`,
      column === 'language' ? 'language' : '',
      editable ? 'editable' : '',
      selected ? 'selected' : '',
      warning ? 'warning' : '',
      editing?.key === key ? 'editing' : ''
    ].join(' ');

    return (
      <td
        key={column}
        rowSpan={span}
        data-r={row}
        data-c={c}
        data-s={span}
        data-key={editable ? key : undefined}
        data-placeholder={editable ? placeholder : undefined}
        className={classes}
        title={title}
      >
        {column === 'number' && (
          <div className='flex flex-col items-center gap-1'>
            {editing?.key === key ? null : <span className='number'>{text}</span>}
            {!snap.locked && editing?.key !== key && (
              <button
                type='button'
                className='btn btn-ghost btn-xs btn-square text-error delete'
                aria-label={`Delete question ${question.number}`}
                onClick={() => handleDelete(question)}
              >
                <Icon name='trash' className='size-3.5' />
              </button>
            )}
          </div>
        )}
        {editing?.key === key ? (
          <CellEditor
            text={text}
            caret={editing.caret}
            placeholder={placeholder}
            onDone={(value) => save(question, column, language, value)}
            onClose={() => setEditing((current) => (current?.key === key ? null : current))}
            onMove={move}
            onPasteBlock={(value) => pasteBlock(value, row, c)}
          />
        ) : (
          column !== 'number' && text
        )}
      </td>
    );
  };

  return (
    <div className='QuestionsTableScroll flex-1 min-h-0 overflow-auto'>
      <table
        ref={tableRef}
        className={`QuestionsTable table table-sm table-pin-rows ${rect ? 'multi' : ''}`}
        onMouseUp={handleMouseUp}
      >
        <colgroup>
          <col className='w-10' />
          <col className='w-24' />
          <col className='w-14' />
          <col className='w-14' />
          <col className='w-16' />
          <col className='w-14' />
          <col />
          <col className='w-1/4' />
        </colgroup>
        <thead>
          <tr>
            <th className='col-number'>
              <ShortHeader label='Question number'>#</ShortHeader>
            </th>
            <th>Type</th>
            <th className='col-maxPoints'>
              <ShortHeader label='Points'>Pts</ShortHeader>
            </th>
            <th className='col-seconds'>
              <ShortHeader label='Seconds'>
                <Icon name='clock' className='size-4' />
              </ShortHeader>
            </th>
            <th className='col-trueFalse'>
              <ShortHeader label='True/False'>T/F</ShortHeader>
            </th>
            <th className='col-language'>
              <ShortHeader label='Language'>
                <Icon name='language' className='size-4' />
              </ShortHeader>
            </th>
            <th>Prompt</th>
            <th>Answer / Clarification</th>
          </tr>
        </thead>
        {/* One tbody per question, so hovering any of its rows shows its delete button. */}
        {questions.map((question, questionIndex) => (
          <tbody key={question.id}>
            {languages.map((language, languageIndex) => (
              <tr key={language} className={languageIndex === n - 1 ? 'question-end' : ''}>
                {languageIndex === 0 &&
                  COLUMNS.slice(0, QUESTION_COLUMNS).map((column) =>
                    renderCell(question, questionIndex, column, language, languageIndex)
                  )}
                {COLUMNS.slice(QUESTION_COLUMNS).map((column) =>
                  renderCell(question, questionIndex, column, language, languageIndex)
                )}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
});

QuestionsTable.displayName = 'QuestionsTable';

// A narrow column's abbreviated or icon header, with its full name as a tooltip.
const ShortHeader = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <span
    className='tooltip tooltip-bottom tooltip-neutral inline-flex h-[1lh] items-center align-top'
    data-tip={label}
    aria-label={label}
  >
    {children}
  </span>
);
