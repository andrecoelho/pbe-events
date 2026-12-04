import { eventIdFromPath } from '@/eventUrls';
import { Avatar } from '@/frontend/components/Avatar';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { CellEditor, CellSelect, useGridEditing } from '@/frontend/components/GridTable';
import { Icon } from '@/frontend/components/Icon';
import { SaveState } from '@/frontend/components/SaveState';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import { roleBadgeColors } from '@/frontend/utils/roleColors';
import { useMemo, useRef } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import './Permissions.css';
import { parseRole, PermissionsValt, type Permission } from './permissionsValt';

const DRAFT_EMAIL = 'draft:email';
const roleKey = (userId: string) => `${userId}:role`;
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
      className='btn btn-ghost btn-xs btn-square text-error tooltip tooltip-left tooltip-neutral'
      data-tip='Remove'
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

  return (
    <div className='Permissions bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
      <div className='flex-1 min-h-0 flex flex-col p-8 w-full max-w-4xl mx-auto'>
        {snap.initialized && (
          <>
            <div className='flex items-center gap-4 mb-3'>
              <p className='text-sm text-base-content/60'>
                Click a role to change it: admins manage the event, judges grade. Add User takes their email.
              </p>
              <div className='flex-1' />
              <SaveState state={snap.saveState} />
            </div>

            <div className='flex-1 min-h-0 overflow-auto'>
              <table ref={tableRef} className='GridTable table table-sm table-pin-rows' onMouseUp={handleMouseUp}>
                <colgroup>
                  <col className='w-12' />
                  <col className='w-1/3' />
                  <col />
                  <col className='w-32' />
                  <col className='w-12' />
                </colgroup>
                <thead>
                  <tr>
                    <th>
                      <span className='sr-only'>Picture</span>
                    </th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>
                      <span className='sr-only'>Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {snap.permissions.map((permission) => (
                    <tr key={permission.userId}>
                      <td>
                        <Avatar user={permission} size='sm' />
                      </td>
                      <td>
                        {permission.firstName} {permission.lastName}
                      </td>
                      <td className='muted'>{permission.email}</td>
                      {renderRole(permission)}
                      <td className='col-delete'>
                        {permission.roleId !== 'owner' &&
                          deleteButton(`Remove ${permission.firstName} ${permission.lastName}`, () =>
                            handleDelete(permission)
                          )}
                      </td>
                    </tr>
                  ))}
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
                      <td className='col-delete'>{deleteButton('Discard the new user', () => valt.discardDraft())}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-end shadow-md-top'>
        <button className='btn btn-primary' disabled={!snap.initialized || !!snap.draft} onClick={handleAdd}>
          <Icon name='plus' className='size-4' />
          Add User
        </button>
      </footer>
    </div>
  );
}

Permissions.displayName = 'Permissions';
