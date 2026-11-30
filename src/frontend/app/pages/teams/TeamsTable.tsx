import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { encodeTsv, isBlock } from '@/frontend/app/pages/questions/questionsGrid';
import { reportFailure } from '@/frontend/utils/api';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import { cellText, COLUMNS, copyRows, isEditable, planPaste, type Column, type Rect } from './teamsGrid';
import type { Team, TeamsValt } from './teamsValt';

// The teams table (#67), built like the questions table (#66): every team as plain text. Dragging across cells
// selects them and Cmd+C copies them as rows; clicking a Name or Language cell edits it. Tab moves to the next
// cell (past the last one it adds a team), Enter finishes, Esc cancels, and pasting a block of names (or Name and
// Language columns) spreads it from the cell, adding teams past the last one.

type Caret = { x: number; y: number } | 'all';

interface Editing {
  key: string;
  caret: Caret;
}

const cellKey = (teamId: string, column: Column) => `${teamId}:${column}`;

const PLACEHOLDERS: Partial<Record<Column, string>> = { name: 'Team name', language: 'Language' };

const cellOf = (node: Node | null | undefined) => {
  const element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element | null);

  return element?.closest?.<HTMLTableCellElement>('td[data-c]') ?? null;
};

const rectOf = (a: HTMLElement, b: HTMLElement): Rect => {
  const row = (td: HTMLElement) => Number(td.dataset.r);
  const column = (td: HTMLElement) => Number(td.dataset.c);

  return {
    r0: Math.min(row(a), row(b)),
    r1: Math.max(row(a), row(b)),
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
    } else if (e.key === 'Enter') {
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

    e.preventDefault();

    if (isBlock(pasted)) {
      cancelled.current = true;
      onPasteBlock(pasted);
    } else {
      // One line, as plain text: a team name has no line breaks.
      document.execCommand('insertText', false, pasted.trim());
    }
  };

  return (
    <div
      ref={ref}
      contentEditable='plaintext-only'
      suppressContentEditableWarning
      className='TeamsTableEditor'
      data-placeholder={placeholder}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={onClose}
    />
  );
};

export function TeamsTable({ valt }: { valt: TeamsValt }) {
  const snap = useSnapshot(valt.store);
  const tableRef = useRef<HTMLTableElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);

  const latest = useRef({ teams: snap.teams, languages: snap.languages, rect });
  useLayoutEffect(() => {
    latest.current = { teams: snap.teams, languages: snap.languages, rect };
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
      const { rect: selected, teams, languages } = latest.current;

      if (selected && e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', encodeTsv(copyRows(teams as Team[], languages, selected)));
      }
    };

    // Pasting while no cell is being edited (or into an empty table) adds teams after the last one.
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const text = e.clipboardData?.getData('text/plain') ?? '';

      if (target?.closest?.('input, textarea, select, [contenteditable], dialog') || text.trim() === '') {
        return;
      }

      e.preventDefault();
      pasteAtEnd.current(text);
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);

    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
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

  // Tab and Shift+Tab, in reading order. Tab past the last cell adds a team and starts on its name.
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

    if (step === 1) {
      const result = await valt.addTeam();

      reportFailure(result);

      if (result.ok) {
        setEditing({ key: cellKey(result.id, 'name'), caret: 'all' });
      }
    }
  };

  const save = async (team: Snapshot<Team>, column: Column, text: string) => {
    reportFailure(await valt.saveCell(team.id, column, text));
  };

  const pasteBlock = async (text: string, row: number, column: number) => {
    setEditing(null);

    const plan = planPaste(text, { row, column }, valt.store.teams, valt.store.languages);

    if (plan.teams.length === 0 && plan.warnings.length === 0) {
      toast.show({ type: 'info', message: 'Nothing to change: the pasted values are already there.' });
      return;
    }

    const result = plan.teams.length > 0 ? await valt.applyPaste(plan) : ({ ok: true } as const);

    reportFailure(result);

    if (plan.warnings.length > 0) {
      alertModal.open(`Pasted, with these problems:\n\n${plan.warnings.join('\n')}`);
    } else if (result.ok) {
      const changed = plan.teams.length - plan.newTeams;
      const parts = [
        plan.newTeams > 0 ? `added ${plan.newTeams} ${plan.newTeams === 1 ? 'team' : 'teams'}` : '',
        changed > 0 ? `changed ${changed}` : ''
      ].filter(Boolean);
      const message = parts.join(', ');

      toast.show({ type: 'success', message: `Pasted: ${message}.` });
    }
  };

  const pasteAtEnd = useRef((text: string) => pasteBlock(text, valt.store.teams.length, COLUMNS.indexOf('name')));

  const handleDelete = async (team: Snapshot<Team>) => {
    if (await confirmModal.open(`Delete team ${team.number}, “${team.name}”?`)) {
      reportFailure(await valt.deleteTeam(team.id));
    }
  };

  const handleCopyLink = async (team: Snapshot<Team>) => {
    const result = await valt.copyTeamLink(team.id);

    if (!result.ok) {
      toast.show({
        type: 'error',
        message: `Your browser didn’t allow copying. ${team.name}’s join link: ${result.link}`,
        persist: true
      });
    }
  };

  const renderCell = (team: Snapshot<Team>, row: number, column: Column) => {
    const c = COLUMNS.indexOf(column);
    const key = cellKey(team.id, column);
    const text = cellText(team as Team, column, snap.languages);
    const editable = isEditable(column);
    const selected = !!rect && c >= rect.c0 && c <= rect.c1 && row >= rect.r0 && row <= rect.r1;
    const copied = snap.copiedTeamIds.has(team.id);

    const classes = [
      `col-${column}`,
      editable ? 'editable' : '',
      selected ? 'selected' : '',
      editing?.key === key ? 'editing' : ''
    ].join(' ');

    return (
      <td
        key={column}
        data-r={row}
        data-c={c}
        data-key={editable ? key : undefined}
        data-placeholder={editable ? PLACEHOLDERS[column] : undefined}
        className={classes}
      >
        {column === 'number' && text}
        {column === 'joinCode' && (
          <div className='flex items-start justify-between gap-1'>
            <span className='font-mono tracking-widest'>{text}</span>
            <button
              type='button'
              className={`btn btn-ghost btn-xs btn-square tooltip tooltip-left tooltip-neutral ${copied ? 'text-success' : 'text-info'}`}
              data-tip={copied ? 'Copied!' : 'Copy join link'}
              aria-label={`Copy join link for team ${team.name}`}
              onClick={() => handleCopyLink(team)}
            >
              <Icon name={copied ? 'check' : 'link'} className='size-3.5' />
            </button>
          </div>
        )}
        {editing?.key === key ? (
          <CellEditor
            text={text}
            caret={editing.caret}
            placeholder={PLACEHOLDERS[column]}
            onDone={(value) => save(team, column, value)}
            onClose={() => setEditing((current) => (current?.key === key ? null : current))}
            onMove={move}
            onPasteBlock={(value) => pasteBlock(value, row, c)}
          />
        ) : (
          editable && text
        )}
      </td>
    );
  };

  return (
    <div className='flex-1 min-h-0 overflow-auto'>
      <table
        ref={tableRef}
        className={`TeamsTable table table-sm table-pin-rows ${rect ? 'multi' : ''}`}
        onMouseUp={handleMouseUp}
      >
        <colgroup>
          <col className='w-16' />
          <col />
          <col className='w-40' />
          <col className='w-36' />
          <col className='w-12' />
        </colgroup>
        <thead>
          <tr>
            <th className='col-number'>#</th>
            <th>Name</th>
            <th>Language</th>
            <th>Join code</th>
            <th>
              <span className='sr-only'>Delete</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {snap.teams.map((team, row) => (
            <tr key={team.id}>
              {COLUMNS.map((column) => renderCell(team, row, column))}
              <td className='col-delete'>
                <button
                  type='button'
                  className='btn btn-ghost btn-xs btn-square text-error tooltip tooltip-left tooltip-neutral'
                  data-tip='Delete team'
                  aria-label={`Delete team ${team.name}`}
                  onClick={() => handleDelete(team)}
                >
                  <Icon name='trash' className='size-3.5' />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

TeamsTable.displayName = 'TeamsTable';
