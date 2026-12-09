import { formatGradedTime } from '@/frontend/app/pages/grade/gradingText';
import { clearAnswersQuestion, clearGradesQuestion } from '@/frontend/app/clearQuestion';
import { graderName, graderShortName } from '@/grading';
import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { CellEditor, CellSelect, useGridEditing } from '@/frontend/components/GridTable';
import { FloatingTip } from '@/frontend/components/FloatingTip';
import { Icon } from '@/frontend/components/Icon';
import { QuestionsTableColumns } from '@/frontend/app/pages/questions/QuestionsTableParts';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import type { QuestionType, SlideType } from '@/types';
import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import {
  cellText,
  COLUMNS,
  copyRows,
  encodeTsv,
  isBlock,
  isQuestionColumn,
  parseSlideType,
  parseTrueFalse,
  parseType,
  planPaste,
  QUESTION_COLUMNS,
  rowStarts,
  SLIDE_TYPE_LABELS,
  slideCellText,
  TYPE_LABELS,
  type Column,
  type GridItem,
  type Rect
} from './questionsGrid';
import {
  canEdit,
  fillInTheBlankIssues,
  gridItems,
  isFrozen,
  useQuestionsValt,
  type Question,
  type Slide
} from './questionsValt';

// The questions table (#66): every question and language at once, as plain text. Dragging across cells selects
// them (shaded whole, like a spreadsheet) and Cmd+C copies them as rows; clicking a cell edits just that cell.
// Tab moves to the next cell, Enter finishes, Esc cancels, and pasting a block spreads it from the cell.

const cellKey = (questionId: string, column: Column, language: string) =>
  `${questionId}:${column}:${isQuestionColumn(COLUMNS.indexOf(column)) ? '' : language}`;

const PLACEHOLDERS: Partial<Record<Column, string>> = { prompt: 'Prompt', answer: 'Answer' };

// The choices of the Type and True/False columns (#101).
const TYPE_OPTIONS = Object.entries(TYPE_LABELS).map(([value, label]) => ({ value: value as QuestionType, label }));
const TRUE_FALSE_OPTIONS = [
  { value: 'True', label: 'True' },
  { value: 'False', label: 'False' }
] as const;
const parseTrueFalseOption = (text: string) => {
  const answer = parseTrueFalse(text);

  return answer === null ? null : answer ? 'True' : 'False';
};
const SLIDE_TYPE_OPTIONS = Object.entries(SLIDE_TYPE_LABELS).map(([value, label]) => ({
  value: value as SlideType,
  label
}));
// A row inserted between (#102) becomes a question or a slide, whichever type is picked.
type InsertType = QuestionType | SlideType;
const INSERT_OPTIONS: { value: InsertType; label: string }[] = [...TYPE_OPTIONS, ...SLIDE_TYPE_OPTIONS];
const parseInsertType = (text: string): InsertType | null => parseType(text) ?? parseSlideType(text);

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

export const QuestionsTable = memo(() => {
  const valt = useQuestionsValt();
  const snap = useSnapshot(valt.store);
  const tableRef = useRef<HTMLTableElement>(null);
  const [rect, setRect] = useState<Rect | null>(null);

  const languages = Object.keys(snap.languages);
  // Questions and slides (#25) in order, and the table row each starts on.
  const items = gridItems(snap.questions, snap.slides);
  const starts = rowStarts(items as GridItem[], languages.length);
  const questionCount = Object.keys(snap.questions).length;
  const n = languages.length;
  // Questions can't be added, deleted or moved (#95).
  const frozen = isFrozen(snap.freeze);

  // Tab past the last cell adds a question and starts on its prompt.
  const { editing, setEditing, handleMouseUp, move, close } = useGridEditing(tableRef, async () => {
    if (isFrozen(valt.store.freeze)) {
      return null;
    }

    const result = await valt.addQuestion('P', 1, 30);

    reportFailure(result);

    return result.ok && languages[0] ? cellKey(result.id, 'prompt', languages[0]) : null;
  });

  const latest = useRef({ items, languages, rect });
  useLayoutEffect(() => {
    latest.current = { items, languages, rect };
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
      const { rect: selected, items: rows, languages: codes } = latest.current;

      if (selected && e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', encodeTsv(copyRows(rows as GridItem[], codes, selected)));
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('copy', handleCopy);

    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('copy', handleCopy);
    };
  }, []);

  const save = async (question: Snapshot<Question>, column: Column, language: string, text: string) => {
    reportFailure(await valt.saveCell(question.id, column, language, text));
  };

  const pasteBlock = async (text: string, row: number, column: number) => {
    setEditing(null);

    const plan = planPaste(text, { row, column }, items as GridItem[], languages);

    if (plan.questions.length === 0 && plan.slides.length === 0 && plan.warnings.length === 0) {
      toast.show({ type: 'info', message: 'Nothing to change: the pasted values are already there.' });
      return;
    }
    const result = await valt.applyPaste(plan);

    reportFailure(result);

    if (plan.warnings.length > 0) {
      alertModal.open(`Pasted, with these problems:\n\n${plan.warnings.join('\n')}`);
    } else if (result.ok) {
      const added = plan.newQuestions + plan.newSlides > 0 ? `, ${plan.newQuestions + plan.newSlides} of them new` : '';
      const questions = plan.questions.length;
      const slides = plan.slides.length;
      const what = [
        questions ? `${questions} ${questions === 1 ? 'question' : 'questions'}` : '',
        slides ? `${slides} ${slides === 1 ? 'slide' : 'slides'}` : ''
      ]
        .filter(Boolean)
        .join(' and ');

      toast.show({ type: 'success', message: `Pasted into ${what}${added}.` });
    }
  };

  // A paste with tabs or line breaks spreads across cells instead of going into the one being edited.
  const pasteIfBlock = (text: string, row: number, column: number) => {
    if (!isBlock(text)) {
      return false;
    }

    void pasteBlock(text, row, column);
    return true;
  };

  const handleDelete = async (question: Snapshot<Question>) => {
    if (await confirmModal.open(`Delete question ${question.number}? This can’t be undone.`)) {
      reportFailure(await valt.deleteQuestion(question));
    }
  };

  // Insert above or below (#102): a row with no type yet, its Type cell open; picking one makes the question or slide.
  // Next to a question or a slide.
  const [inserting, setInserting] = useState<{
    id: string;
    kind: 'question' | 'slide';
    number: number;
    where: 'above' | 'below';
  } | null>(null);

  const handleInsert = (item: { id: string; number: number }, kind: 'question' | 'slide', where: 'above' | 'below') => {
    setEditing(null);
    setInserting({ id: item.id, kind, number: item.number, where });
  };

  const handleInsertType = async (type: InsertType) => {
    if (!inserting) {
      return;
    }

    const { id, kind, number, where } = inserting;
    const nextToSlide = kind === 'slide' ? { slideId: id, where } : undefined;

    if (type === 'slide' || type === 'pause') {
      // Next to a question: above, right before it, after its slides; below, before the next question's slides, or at
      // the end.
      const beforeQuestion = where === 'above' ? number : number < questionCount ? number + 1 : null;
      const result = await valt.addSlide(
        type,
        type === 'pause' ? 'Break. We’ll be back soon.' : 'New slide',
        type === 'pause' ? 300 : 0,
        nextToSlide ? null : beforeQuestion,
        nextToSlide ? { nextToSlide } : { first: where === 'below' }
      );

      reportFailure(result);

      if (result.ok) {
        setEditing({ key: `${result.id}:prompt:`, caret: 'all' });
      }

      return;
    }

    const result = await valt.addQuestion(
      type,
      1,
      30,
      nextToSlide ? { nextToSlide } : where === 'above' ? { insertBefore: number } : { insertAfter: number }
    );

    reportFailure(result);

    if (result.ok && languages[0]) {
      setEditing({ key: cellKey(result.id, 'prompt', languages[0]), caret: 'all' });
    }
  };

  // The row being inserted: just its Type cell, open on every question and slide type.
  const insertingRow = (
    <tbody key='inserting' className='inserting'>
      <tr className='question-end'>
        <td className='col-number' />
        <td className='col-type editing'>
          <CellSelect
            options={INSERT_OPTIONS}
            value={'' as InsertType}
            parse={parseInsertType}
            onPick={(type) => void handleInsertType(type)}
            onClose={() => setInserting(null)}
            onMove={() => setInserting(null)}
          />
        </td>
        <td colSpan={COLUMNS.length - 2} className='text-base-content/60'>
          Pick a question or slide type
        </td>
      </tr>
    </tbody>
  );

  const handleClearGrades = async (question: Snapshot<Question>) => {
    if (await confirmModal.open(clearGradesQuestion(question.number))) {
      reportFailure(await valt.clearGrades(question));
    }
  };

  const handleClearAnswers = async (question: Snapshot<Question>) => {
    if (await confirmModal.open(clearAnswersQuestion(question.number, question.answerCount))) {
      reportFailure(await valt.clearAnswers(question));
    }
  };

  const handleDeleteSlide = async (slide: Snapshot<Slide>) => {
    if (await confirmModal.open(`Delete slide ${slide.number}? This can’t be undone.`)) {
      reportFailure(await valt.deleteSlide(slide));
    }
  };

  // A slide's row (#25): its own number, type and countdown, then its text across Language, Prompt and Answer.
  const renderSlideRow = (slide: Snapshot<Slide>, row: number) => {
    const columns: Column[] = ['number', 'type', 'maxPoints', 'seconds', 'trueFalse', 'prompt'];

    return (
      <tbody key={slide.id} className={`slide ${slide.type === 'pause' ? 'pause' : ''}`}>
        {/* Two rows, like a question with two languages (the layout rule below): its own cells in the first, its
            buttons in one cell under them, and its text spanning both. */}
        <tr>
          {columns.map((column) => {
            const c = column === 'prompt' ? COLUMNS.indexOf('language') : COLUMNS.indexOf(column);
            const key = `${slide.id}:${column}:`;
            const editable =
              column === 'number'
                ? !frozen
                : ['type', 'prompt'].includes(column) || (column === 'seconds' && slide.type === 'pause');
            const span = column === 'prompt' ? 3 : 1;
            const selected = !!rect && c + span - 1 >= rect.c0 && c <= rect.c1 && row >= rect.r0 && row <= rect.r1;
            const text = slideCellText(slide as Slide, column);
            // # edits which question it comes before.
            const editText = column === 'number' ? String(slide.beforeQuestion ?? questionCount + 1) : text;
            const classes = [
              `col-${column}`,
              column === 'prompt' ? 'ends-row' : 'merged',
              editable ? 'editable' : '',
              selected ? 'selected' : '',
              editing?.key === key ? 'editing' : ''
            ].join(' ');

            return (
              <td
                key={column}
                colSpan={span}
                rowSpan={column === 'prompt' ? 2 : undefined}
                data-r={row}
                data-c={c}
                data-s={1}
                data-key={editable ? key : undefined}
                data-placeholder={
                  editable
                    ? column === 'seconds'
                      ? 'm:ss'
                      : column === 'prompt'
                        ? 'Slide text'
                        : undefined
                    : undefined
                }
                className={classes}
                title={
                  column === 'number' && editable
                    ? 'Type the number of the question it comes before, or s3 to take slide 3’s place'
                    : undefined
                }
              >
                {column === 'number' && editing?.key !== key && <span className='number'>{text}</span>}
                {editing?.key === key && column === 'type' ? (
                  <CellSelect
                    options={SLIDE_TYPE_OPTIONS}
                    value={slide.type}
                    parse={parseSlideType}
                    onPick={async (value) => reportFailure(await valt.saveSlideCell(slide.id, column, value))}
                    onClose={() => close(key)}
                    onMove={move}
                    onPaste={(value) => pasteIfBlock(value, row, c)}
                  />
                ) : editing?.key === key ? (
                  <CellEditor
                    text={editText}
                    caret={editing.caret}
                    onDone={async (value) => reportFailure(await valt.saveSlideCell(slide.id, column, value))}
                    multiline={column === 'prompt'}
                    onClose={() => close(key)}
                    onMove={move}
                    onPaste={(value) => pasteIfBlock(value, row, c)}
                  />
                ) : (
                  column !== 'number' && text
                )}
              </td>
            );
          })}
        </tr>
        <tr className='question-end'>
          {/* Not a grid cell: clicks and keys go to the cells above. */}
          <td
            colSpan={QUESTION_COLUMNS}
            className={`merged question-status actions ${
              rect && rect.c0 === 0 && rect.c1 >= QUESTION_COLUMNS - 1 && row >= rect.r0 && row <= rect.r1
                ? 'selected'
                : ''
            }`}
          >
            {!frozen && (
              <RowActions
                name={`slide ${slide.number}`}
                onInsert={(where) => handleInsert(slide, 'slide', where)}
                onDelete={() => handleDeleteSlide(slide)}
              />
            )}
          </td>
        </tr>
      </tbody>
    );
  };

  // Every one of a question's own cells is selected, so the cell under them looks selected too.
  const questionSelected = (start: number) =>
    !!rect && rect.c0 === 0 && rect.c1 >= QUESTION_COLUMNS - 1 && start + n - 1 >= rect.r0 && start <= rect.r1;

  // Layout rule: the question's own cells (# to T/F) are in the first language's row only, and the space under them
  // is this one cell, spanning those columns and the remaining rows (with one language, a row of its own; slides have
  // the same). Its insert and delete buttons, top left in one line, or once answered its lock, who graded it, and
  // clearing. Not a grid cell: clicks and keys go to the cells above.
  const statusCell = (question: Snapshot<Question>, start: number) => (
    <td
      colSpan={QUESTION_COLUMNS}
      rowSpan={Math.max(1, n - 1)}
      className={`merged question-status ${frozen ? '' : 'actions'} ${questionSelected(start) ? 'selected' : ''}`}
    >
      {!frozen && (
        <RowActions
          name={`question ${question.number}`}
          onInsert={(where) => handleInsert(question, 'question', where)}
          onDelete={() => handleDelete(question)}
        />
      )}
      {question.answered && (
        <QuestionStatus question={question} onClearGrades={handleClearGrades} onClearAnswers={handleClearAnswers} />
      )}
    </td>
  );

  const renderCell = (
    question: Snapshot<Question>,
    start: number,
    column: Column,
    language: string,
    languageIndex: number
  ) => {
    const c = COLUMNS.indexOf(column);
    const merged = isQuestionColumn(c);
    const row = start + (merged ? 0 : languageIndex);
    const span = merged ? n : 1;
    const key = cellKey(question.id, column, language);
    const text = cellText(question as Question, column, language);
    const editable =
      column !== 'language' &&
      (column === 'number' ? !frozen : canEdit(question, column)) &&
      !(column === 'maxPoints' && question.type === 'FB') &&
      !(column === 'trueFalse' && question.type !== 'TF');
    const selected = !!rect && c >= rect.c0 && c <= rect.c1 && row + span - 1 >= rect.r0 && row <= rect.r1;
    const placeholder =
      column === 'answer' && question.type === 'TF'
        ? 'Clarification'
        : column === 'answer' && question.type === 'FB'
          ? 'part, part'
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
      // One language: its cells span the row under the question's own cells too, so they end the question.
      !merged && n === 1 ? 'ends-row' : '',
      editing?.key === key ? 'editing' : ''
    ].join(' ');

    return (
      <td
        key={column}
        // The question's own cells take its first row (still covering all its rows for selection, data-s); the cell
        // under them fills the rest, or with one language a row of its own.
        rowSpan={merged ? 1 : n === 1 ? 2 : 1}
        data-r={row}
        data-c={c}
        data-s={span}
        data-key={editable ? key : undefined}
        data-placeholder={editable ? placeholder : undefined}
        className={classes}
        title={title}
      >
        {column === 'number' && editing?.key !== key && <span className='number'>{text}</span>}
        {editing?.key === key && column === 'type' ? (
          <CellSelect
            options={TYPE_OPTIONS}
            value={question.type}
            parse={parseType}
            onPick={(value) => save(question, column, language, value)}
            onClose={() => close(key)}
            onMove={move}
            onPaste={(value) => pasteIfBlock(value, row, c)}
          />
        ) : editing?.key === key && column === 'trueFalse' ? (
          <CellSelect
            options={TRUE_FALSE_OPTIONS}
            value={text === 'True' ? 'True' : 'False'}
            parse={parseTrueFalseOption}
            onPick={(value) => save(question, column, language, value)}
            onClose={() => close(key)}
            onMove={move}
            onPaste={(value) => pasteIfBlock(value, row, c)}
          />
        ) : editing?.key === key ? (
          <CellEditor
            text={text}
            caret={editing.caret}
            placeholder={placeholder}
            onDone={(value) => save(question, column, language, value)}
            multiline
            onClose={() => close(key)}
            onMove={move}
            onPaste={(value) => pasteIfBlock(value, row, c)}
          />
        ) : column === 'language' ? (
          <LanguageBadge code={language} color={snap.languageColors[language]} />
        ) : (
          column !== 'number' && text
        )}
      </td>
    );
  };

  return (
    <div className='QuestionsTableScroll surface flex-1 min-h-0 overflow-auto'>
      <FloatingTip />
      <table
        ref={tableRef}
        className={`QuestionsTable table table-sm table-pin-rows ${rect ? 'multi' : ''}`}
        onMouseUp={handleMouseUp}
      >
        <QuestionsTableColumns help />
        {/* One tbody per question (and slide), so hovering any of its rows shows its delete button. */}
        {items.map((item, index) => {
          const row =
            item.kind === 'slide' ? (
              renderSlideRow(item, starts[index]!)
            ) : (
              <tbody key={item.id} className={item.answered ? 'answered' : undefined}>
                {languages.map((language, languageIndex) => (
                  <tr key={language} className={languageIndex === n - 1 && n > 1 ? 'question-end' : ''}>
                    {languageIndex === 0 &&
                      COLUMNS.slice(0, QUESTION_COLUMNS).map((column) =>
                        renderCell(item, starts[index]!, column, language, languageIndex)
                      )}
                    {languageIndex === 1 && statusCell(item, starts[index]!)}
                    {COLUMNS.slice(QUESTION_COLUMNS).map((column) =>
                      renderCell(item, starts[index]!, column, language, languageIndex)
                    )}
                  </tr>
                ))}
                {n === 1 && <tr className='question-end'>{statusCell(item, starts[index]!)}</tr>}
              </tbody>
            );

          if (inserting?.id !== item.id) {
            return row;
          }

          return (
            <Fragment key={item.id}>
              {inserting.where === 'above' && insertingRow}
              {row}
              {inserting.where === 'below' && insertingRow}
            </Fragment>
          );
        })}
      </table>
    </div>
  );
});

QuestionsTable.displayName = 'QuestionsTable';

// On an answered question's number (#95): why its row is read-only.
const FrozenMark = ({ graded }: { graded: boolean }) => {
  const tip = graded
    ? 'Answered and graded: read-only. To correct its answer key, clear its grades, then grade it again.'
    : 'Answered: only the answer key can be corrected. Clear its answers to change the rest.';

  return (
    <span className='text-base-content/60' data-float-tip={tip} aria-label={tip}>
      <Icon name='lock-closed' className='size-3.5' />
    </span>
  );
};

// Under an answered question's lock (#96): clear its grades (graded rows) or its answers.
const ClearButton = ({
  label,
  icon,
  onClick
}: {
  label: string;
  icon: 'arrow-path' | 'x-circle';
  onClick: () => void;
}) => (
  <button
    type='button'
    className='btn btn-ghost btn-xs btn-square text-error'
    data-float-tip={label}
    aria-label={label}
    onClick={onClick}
  >
    <Icon name={icon} className='size-3.5' />
  </button>
);

// Shown on hovering a question or slide, while nobody has answered any question (#95): insert a question or slide
// above or below it (#102), or delete it.
const RowActions = ({
  name,
  onInsert,
  onDelete
}: {
  name: string;
  onInsert: (where: 'above' | 'below') => void;
  onDelete: () => void;
}) => (
  <span className='inline-flex'>
    {(['above', 'below'] as const).map((where) => (
      <button
        key={where}
        type='button'
        className='btn btn-ghost btn-xs btn-square row-action'
        aria-label={`Insert ${where} ${name}`}
        onClick={() => onInsert(where)}
      >
        <Icon name={where === 'above' ? 'insert-above' : 'insert-below'} className='size-3.5' />
      </button>
    ))}
    <button
      type='button'
      className='btn btn-ghost btn-xs btn-square text-error delete'
      aria-label={`Delete ${name}`}
      onClick={onDelete}
    >
      <Icon name='trash' className='size-3.5' />
    </button>
  </span>
);

// An answered question's status (#95, #96, #106): its lock, who graded it and when, and clearing its grades or answers.
const QuestionStatus = ({
  question,
  onClearGrades,
  onClearAnswers
}: {
  question: Snapshot<Question>;
  onClearGrades: (question: Snapshot<Question>) => void;
  onClearAnswers: (question: Snapshot<Question>) => void;
}) => (
  <div className='flex flex-wrap items-center justify-center gap-x-2'>
    <FrozenMark graded={question.graded} />
    {question.graded && <GradedMark question={question} />}
    <span className='flex'>
      {question.graded && (
        <ClearButton
          label={`Clear question ${question.number}’s grades`}
          icon='arrow-path'
          onClick={() => onClearGrades(question)}
        />
      )}
      <ClearButton
        label={`Clear question ${question.number}’s answers`}
        icon='x-circle'
        onClick={() => onClearAnswers(question)}
      />
    </span>
  </div>
);

// In a graded question's status (#106): who graded it and when.
const GradedMark = ({
  question
}: {
  question: Snapshot<Pick<Question, 'fullyGraded' | 'graders' | 'lastGradedAt'>>;
}) => {
  const time = question.lastGradedAt ? formatGradedTime(new Date(question.lastGradedAt).getTime()) : '';
  const tip =
    `${question.fullyGraded ? 'Graded' : 'Partly graded'} by ${question.graders.map(graderName).join(', ')}` +
    (time ? `, last at ${time}` : '');

  return (
    <span
      className={`text-xs truncate ${question.fullyGraded ? 'text-success' : 'text-warning'}`}
      data-float-tip={tip}
      aria-label={tip}
    >
      {question.graders.map(graderShortName).join(', ')}
      {time && ` · ${time}`}
    </span>
  );
};
