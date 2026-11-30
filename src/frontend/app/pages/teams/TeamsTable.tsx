import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { CellEditor, useGridEditing } from '@/frontend/components/GridTable';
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

export function TeamsTable({ valt }: { valt: TeamsValt }) {
  const snap = useSnapshot(valt.store);
  const tableRef = useRef<HTMLTableElement>(null);
  const [rect, setRect] = useState<Rect | null>(null);

  // Tab past the last cell adds a team and starts on its name.
  const { editing, setEditing, handleMouseUp, move, close } = useGridEditing(tableRef, async () => {
    const result = await valt.addTeam();

    reportFailure(result);

    return result.ok ? cellKey(result.id, 'name') : null;
  });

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

  // A paste with tabs or line breaks spreads across cells instead of going into the one being edited.
  const pasteIfBlock = (text: string, row: number, column: number) => {
    if (!isBlock(text)) {
      return false;
    }

    void pasteBlock(text, row, column);
    return true;
  };

  const pasteAtEnd = useRef((text: string) => pasteBlock(text, valt.store.teams.length, COLUMNS.indexOf('name')));

  const handleDelete = async (team: Snapshot<Team>) => {
    if (await confirmModal.open(`Delete team ${team.number}, “${team.name}”?`)) {
      reportFailure(await valt.deleteTeam(team.id));
    }
  };

  const handleNewCode = async (team: Snapshot<Team>) => {
    const confirmed = await confirmModal.open(
      `Make a new code for team ${team.number}, “${team.name}”? The old code and link will stop working. ` +
        'A device that already joined stays connected.'
    );

    if (confirmed) {
      const result = await valt.renewJoinCode(team.id);

      reportFailure(result);

      if (result.ok) {
        toast.show({ type: 'success', message: `Team ${team.number} has a new code.` });
      }
    }
  };

  const handleRelease = async (team: Snapshot<Team>) => {
    const confirmed = await confirmModal.open(
      `Release team ${team.number}, “${team.name}”, from its device? It will be disconnected, and the team can ` +
        'join again on any device with its code.'
    );

    if (confirmed) {
      const result = await valt.releaseDevice(team.id);

      reportFailure(result);

      if (result.ok) {
        toast.show({ type: 'success', message: `Team ${team.number} released.` });
      }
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
            onClose={() => close(key)}
            onMove={move}
            onPaste={(value) => pasteIfBlock(value, row, c)}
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
          <col className='w-20' />
        </colgroup>
        <thead>
          <tr>
            <th className='col-number'>#</th>
            <th>Name</th>
            <th>Language</th>
            <th>Join code</th>
            <th>
              <span className='sr-only'>Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {snap.teams.map((team, row) => (
            <tr key={team.id}>
              {COLUMNS.map((column) => renderCell(team, row, column))}
              <td className='col-delete'>
                <div className='flex justify-center'>
                  <button
                    type='button'
                    className='btn btn-ghost btn-xs btn-square w-5 text-accent tooltip tooltip-left tooltip-neutral'
                    data-tip='New code'
                    aria-label={`New code for team ${team.name}`}
                    onClick={() => handleNewCode(team)}
                  >
                    <Icon name='key' className='size-3.5' />
                  </button>
                  <button
                    type='button'
                    className='btn btn-ghost btn-xs btn-square w-5 text-warning tooltip tooltip-left tooltip-neutral'
                    data-tip={team.hasDevice ? 'Release device' : 'No device has joined'}
                    aria-label={`Release device for team ${team.name}`}
                    aria-disabled={!team.hasDevice}
                    onClick={() => team.hasDevice && handleRelease(team)}
                  >
                    <Icon name='signal-slash' className={`size-3.5 ${team.hasDevice ? '' : 'opacity-30'}`} />
                  </button>
                  <button
                    type='button'
                    className='btn btn-ghost btn-xs btn-square w-5 text-error tooltip tooltip-left tooltip-neutral'
                    data-tip='Delete team'
                    aria-label={`Delete team ${team.name}`}
                    onClick={() => handleDelete(team)}
                  >
                    <Icon name='trash' className='size-3.5' />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

TeamsTable.displayName = 'TeamsTable';
