import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import { eventIdFromPath } from '@/eventUrls';
import { Avatar } from '@/frontend/components/Avatar';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { CoverageGapsStrip, gapsSummary } from '@/frontend/components/CoverageGaps';
import {
  CellEditor,
  CellMultiSelect,
  CellQuestionSet,
  CellSelect,
  useGridEditing
} from '@/frontend/components/GridTable';
import { FloatingTip } from '@/frontend/components/FloatingTip';
import { HelpTip } from '@/frontend/components/HelpTip';
import { Icon } from '@/frontend/components/Icon';
import { SaveState } from '@/frontend/components/SaveState';
import { SortHeader, sortRows, useSort } from '@/frontend/components/SortHeader';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import { roleBadgeColors } from '@/frontend/utils/roleColors';
import { hasAssignment, resolvePart, uncoveredQuestions } from '@/judgeAssignments';
import { Fragment, useMemo, useRef } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import './Permissions.css';
import { parseRole, PermissionsValt, type Permission } from './permissionsValt';

const DRAFT_EMAIL = 'draft:email';
// How the Role column sorts.
const ROLE_ORDER: string[] = ['owner', 'admin', 'judge'];
const roleKey = (userId: string) => `${userId}:role`;
const assignmentKey = (userId: string, part: 'questions' | 'teams' | 'languages') => `${userId}:${part}`;
// The roles a cell can pick (#101); an event's owner isn't one of them.
const ROLE_OPTIONS = [
  { value: 'admin', label: 'admin' },
  { value: 'judge', label: 'judge' }
] as const;

const init = () => {
  const valt = new PermissionsValt();
  const url = new URL(window.location.href);
  const eventId = eventIdFromPath(url.pathname);

  if (eventId) {
    valt.init(eventId).then((result) => {
      if (!result.ok) {
        toast.show({ message: result.error, type: 'error', persist: true });
      }
    });
  }

  return valt;
};

export function Permissions() {
  const valt = useMemo(init, []);
  const snap = useSnapshot(valt.store);
  const tableRef = useRef<HTMLTableElement>(null);
  const { editing, setEditing, handleMouseUp, move, close } = useGridEditing(tableRef);
  const [sort, sortBy] = useSort<'name' | 'email' | 'role'>({ column: 'name', direction: 'asc' });

  const handleAdd = () => {
    valt.startDraft();
    setEditing({ key: DRAFT_EMAIL, caret: 'all' });
  };

  const handleEmailDone = async (text: string) => {
    const result = await valt.addByEmail(text);

    reportFailure(result);

    // Found them: on to their role, unless another cell is being edited already.
    if (result.ok && result.userId) {
      const key = roleKey(result.userId);

      setEditing((current) => current ?? { key, caret: 'all' });
    }
  };

  const handleDelete = async (permission: Snapshot<Permission>) => {
    const name = `${permission.firstName} ${permission.lastName}`;

    if (await confirmModal.open(`Remove ${name}’s ${permission.roleId} role on this event?`)) {
      reportFailure(await valt.deletePermission(permission.userId));
    }
  };

  const deleteButton = (label: string, onClick: () => void) => (
    <button
      type='button'
      className='btn btn-ghost btn-xs btn-square text-error'
      data-float-tip='Remove'
      aria-label={label}
      onClick={onClick}
    >
      <Icon name='trash' className='size-3.5' />
    </button>
  );

  const renderRole = (permission: Snapshot<Permission>) => {
    const key = roleKey(permission.userId);
    const editable = permission.roleId !== 'owner';

    return (
      <td
        data-key={editable ? key : undefined}
        data-placeholder={editable ? 'admin or judge' : undefined}
        className={`${editable ? 'editable' : ''} ${editing?.key === key ? 'editing' : ''}`}
        title={editable ? undefined : 'An event’s owner can’t be changed here'}
      >
        {editing?.key === key ? (
          <CellSelect
            options={ROLE_OPTIONS}
            value={permission.roleId as 'admin' | 'judge'}
            parse={parseRole}
            onPick={async (value) => reportFailure(await valt.saveRole(permission.userId, value))}
            onClose={() => close(key)}
            onMove={move}
          />
        ) : (
          <span className={`badge badge-sm ${roleBadgeColors[permission.roleId]}`}>{permission.roleId}</span>
        )}
      </td>
    );
  };

  // Judges' assignments (#28).
  const teamLabel = (team: { number: number; name: string }) => `${team.number} · ${team.name}`;
  const teamOptions = snap.teams.map((team) => ({ value: team.id, label: teamLabel(team) }));
  const languageOptions = snap.languages.map((language) => ({
    value: language.id,
    label: `${language.code.toUpperCase()} · ${language.name}`
  }));
  const judges = snap.permissions.filter((permission) => permission.roleId === 'judge');
  const gaps = uncoveredQuestions(
    judges.map((judge) => resolvePart(valt.assignmentOf(judge.userId), snap.questions, snap.teams)),
    snap.questions,
    snap.teams,
    snap.languages
  );

  const languageBadges = (ids: readonly string[]) =>
    ids.map((id) => {
      const language = snap.languages.find((l) => l.id === id);

      return (
        language && (
          <span key={id} className='mr-1' title={language.name}>
            <LanguageBadge code={language.code} color={language.color} />
          </span>
        )
      );
    });

  const teamLines = (ids: readonly string[]) =>
    ids.map((id) => {
      const team = snap.teams.find((t) => t.id === id);

      return team && <div key={id}>{teamLabel(team)}</div>;
    });

  const editableCell = (key: string, placeholder: string, content: React.ReactNode, editor: React.ReactNode) => (
    <td
      data-key={key}
      data-placeholder={placeholder}
      className={`editable editable-tint align-top ${editing?.key === key ? 'editing' : ''}`}
    >
      {editing?.key === key ? editor : content}
    </td>
  );

  // A judge's assignment (#28), in its own small table under their row: shown while it has anything in it, or once
  // the plus in their actions opens it.
  const renderAssignment = (permission: Snapshot<Permission>) => {
    const { userId } = permission;
    const assignment = valt.assignmentOf(userId);
    const questionsKey = assignmentKey(userId, 'questions');
    const teamsKey = assignmentKey(userId, 'teams');
    const languagesKey = assignmentKey(userId, 'languages');

    return (
      <tr className='assignment'>
        <td />
        <td colSpan={4} className='pt-0'>
          <table
            className='GridTable table table-xs w-auto min-w-2/3 bg-base-100 border border-base-300 rounded-box'
            aria-label={`${permission.firstName} ${permission.lastName}’s assignment`}
          >
            <colgroup>
              <col className='w-48' />
              <col className='w-56' />
              <col className='w-32' />
              <col className='w-10' />
            </colgroup>
            <thead>
              <tr>
                <th>Questions</th>
                <th>Teams</th>
                <th>Languages</th>
                <th>
                  <span className='sr-only'>Clear</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                {editableCell(
                  questionsKey,
                  'All questions',
                  assignment.questions,
                  <CellQuestionSet
                    text={assignment.questions}
                    questions={snap.questions}
                    onDone={async (text) => reportFailure(await valt.saveAssignment(userId, { questions: text }))}
                    onClose={() => close(questionsKey)}
                    onMove={move}
                  />
                )}
                {editableCell(
                  teamsKey,
                  'All teams',
                  assignment.teamIds.length > 0 && teamLines(assignment.teamIds),
                  <CellMultiSelect
                    options={teamOptions}
                    values={assignment.teamIds}
                    renderValues={teamLines}
                    placeholder={assignment.teamIds.length > 0 ? 'Type to filter' : 'All teams · type to filter'}
                    onDone={async (teamIds) => reportFailure(await valt.saveAssignment(userId, { teamIds }))}
                    onClose={() => close(teamsKey)}
                    onMove={move}
                  />
                )}
                {editableCell(
                  languagesKey,
                  'All',
                  assignment.languageIds.length > 0 && languageBadges(assignment.languageIds),
                  <CellMultiSelect
                    options={languageOptions}
                    values={assignment.languageIds}
                    renderValues={languageBadges}
                    placeholder={assignment.languageIds.length > 0 ? 'Type to filter' : 'All · type to filter'}
                    onDone={async (languageIds) => reportFailure(await valt.saveAssignment(userId, { languageIds }))}
                    onClose={() => close(languagesKey)}
                    onMove={move}
                  />
                )}
                <td className='align-top'>
                  <button
                    type='button'
                    className='btn btn-ghost btn-xs btn-square text-error'
                    data-float-tip='Clear the assignment'
                    aria-label={`Clear ${permission.firstName} ${permission.lastName}’s assignment`}
                    onClick={async () => {
                      if ([questionsKey, teamsKey, languagesKey].includes(editing?.key ?? '')) {
                        setEditing(null);
                      }

                      reportFailure(await valt.clearAssignment(userId));
                    }}
                  >
                    <Icon name='x-circle' className='size-4' />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </td>
      </tr>
    );
  };

  // The plus in a judge's actions: opens an empty assignment on its Questions cell; closes it again while empty.
  const assignmentButton = (permission: Snapshot<Permission>, name: string, open: boolean) => (
    <button
      type='button'
      className='btn btn-ghost btn-xs btn-square text-primary'
      data-float-tip={open ? 'Close the assignment' : 'Add an assignment'}
      aria-label={open ? `Close ${name}’s assignment` : `Add an assignment for ${name}`}
      onClick={() => {
        valt.toggleAssignments(permission.userId);

        if (!open) {
          setEditing({ key: assignmentKey(permission.userId, 'questions'), caret: 'all' });
        }
      }}
    >
      <Icon name={open ? 'x-mark' : 'plus-circle'} className='size-4' />
    </button>
  );

  return (
    <div className='Permissions flex-1 relative flex flex-col overflow-auto'>
      <div className={`flex-1 min-h-0 flex flex-col p-8 w-full mx-auto ${gaps.length > 0 ? 'max-w-6xl' : 'max-w-4xl'}`}>
        {snap.initialized && (
          <>
            <div className='flex items-stretch gap-4 mb-4'>
              <p className='surface toolbar-panel flex-1 text-base-content/80'>
                Click a role to change it: admins manage the event, judges grade. Assignments split the grading among
                judges. Add User takes their email.{' '}
                <HelpTip label='Judge assignments' href='/docs/permissions#split-the-grading'>
                  Give each judge the questions, teams or languages they grade; an empty part means all. A judge with no
                  assignment grades everything, and Coverage gaps shows answers no judge is expecting.
                </HelpTip>
              </p>
              <div className='surface toolbar-panel flex-none'>
                <SaveState state={snap.saveState} />
                <button className='btn btn-primary btn-sm' disabled={!!snap.draft} onClick={handleAdd}>
                  <Icon name='plus' className='size-4' />
                  Add User
                </button>
              </div>
            </div>

            <div className='flex-1 min-h-0 flex items-start gap-4'>
              {gaps.length > 0 && (
                // Beside the table, so however many gaps there are, the table stays in view (#113).
                <aside
                  aria-label='Coverage gaps'
                  // A surface like the table's, so the background picture doesn't show through; the warning tint is a
                  // gradient layered on top of it.
                  className='surface flex-none self-start max-h-full overflow-auto bg-linear-to-b from-warning/10 to-warning/10 p-3 w-min min-w-44'
                >
                  <div className='flex items-center gap-2 font-semibold text-sm mb-1 whitespace-nowrap'>
                    <Icon name='exclamation-triangle' className='size-4 text-warning' />
                    Coverage gaps
                  </div>
                  <p className='text-xs text-base-content/70 mb-2'>{gapsSummary(gaps)}</p>
                  <CoverageGapsStrip questions={snap.questions} gaps={gaps} />
                </aside>
              )}
              <div className='surface flex-1 min-w-0 max-h-full overflow-auto'>
                <table ref={tableRef} className='GridTable table table-sm table-pin-rows' onMouseUp={handleMouseUp}>
                  <colgroup>
                    <col className='w-12' />
                    <col className='w-1/3' />
                    <col />
                    <col className='w-32' />
                    <col className='w-20' />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>
                        <span className='sr-only'>Picture</span>
                      </th>
                      <SortHeader column='name' label='Name' sort={sort} onSort={sortBy} />
                      <SortHeader column='email' label='Email' sort={sort} onSort={sortBy} />
                      <SortHeader column='role' label='Role' sort={sort} onSort={sortBy} />
                      <th>
                        <span className='sr-only'>Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortRows(snap.permissions, sort, {
                      name: (permission) => `${permission.firstName} ${permission.lastName}`,
                      email: (permission) => permission.email,
                      role: (permission) => ROLE_ORDER.indexOf(permission.roleId)
                    }).map((permission) => {
                      const isJudge = permission.roleId === 'judge';
                      const hasAny = isJudge && hasAssignment(valt.assignmentOf(permission.userId));
                      const open = isJudge && snap.openAssignments.includes(permission.userId);
                      const name = `${permission.firstName} ${permission.lastName}`;

                      return (
                        <Fragment key={permission.userId}>
                          <tr className={hasAny || open ? 'has-assignment' : ''}>
                            <td>
                              <Avatar user={permission} size='sm' />
                            </td>
                            <td>{name}</td>
                            <td className='muted'>{permission.email}</td>
                            {renderRole(permission)}
                            <td className='col-delete'>
                              <div className='flex justify-end'>
                                {isJudge && !hasAny && assignmentButton(permission, name, open)}
                                {permission.roleId !== 'owner' &&
                                  deleteButton(`Remove ${name}`, () => handleDelete(permission))}
                              </div>
                            </td>
                          </tr>
                          {(hasAny || open) && renderAssignment(permission)}
                        </Fragment>
                      );
                    })}
                    {snap.draft && (
                      <tr>
                        <td />
                        <td className='muted'>New user</td>
                        <td
                          data-key={DRAFT_EMAIL}
                          data-placeholder='Their email address'
                          className={`editable ${editing?.key === DRAFT_EMAIL ? 'editing' : ''}`}
                        >
                          {editing?.key === DRAFT_EMAIL ? (
                            <CellEditor
                              text={snap.draft.email}
                              caret={editing.caret}
                              placeholder='Their email address'
                              onDone={handleEmailDone}
                              onClose={() => close(DRAFT_EMAIL)}
                              onMove={move}
                            />
                          ) : (
                            snap.draft.email
                          )}
                        </td>
                        <td className='muted'>judge</td>
                        <td className='col-delete'>
                          {deleteButton('Discard the new user', () => valt.discardDraft())}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
      <FloatingTip />
    </div>
  );
}

Permissions.displayName = 'Permissions';
