import { allTags } from '@/eventTags';
import { eventUrl } from '@/eventUrls';
import { exportEventFile, importEventFile } from '@/frontend/app/eventFileActions';
import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon, type IconName } from '@/frontend/components/Icon';
import { memo, useRef, type CSSProperties } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import { eventAction, eventStatus, eventStatusLine, type EventAction, type StatusTone } from './eventCardView';
import { eventNameModal } from './EventNameModal';
import { eventTagsModal } from './EventTagsModal';
import { useEventsValt, type PBEEvent } from './eventValt';
import { TagPill } from './TagPill';

// The icon before the status line, in a color that says how things stand (3:1 or more on white, as icons need).
const STATUS_ICONS: Record<StatusTone, { icon: IconName; color: string }> = {
  ready: { icon: 'check-circle', color: 'text-green-700' },
  setup: { icon: 'exclamation-triangle', color: 'text-orange-700' },
  live: { icon: 'signal', color: 'text-red-700' },
  paused: { icon: 'pause-circle', color: 'text-orange-700' },
  grading: { icon: 'check-circle', color: 'text-base-content/70' },
  done: { icon: 'check-circle', color: 'text-base-content/70' }
};

const ACTION_COLORS: Record<EventAction['tone'], string> = {
  primary: 'btn-primary',
  plain: 'bg-base-100 border-slate-300 hover:bg-slate-100'
};

type MenuItem = { label: string; icon: IconName; onClick: () => void; danger?: boolean } | 'divider';

// The ⋯ button and its menu, shown in the top layer under the button.
function ActionsMenu({ event, items }: { event: Snapshot<PBEEvent>; items: MenuItem[] }) {
  const menuRef = useRef<HTMLUListElement>(null);
  const id = `event-actions-${event.id}`;
  const anchor = `--${id}`;

  return (
    <div className='flex'>
      <button
        className='btn btn-square shadow-none bg-base-100 border-slate-300 hover:bg-slate-100'
        popoverTarget={id}
        style={{ anchorName: anchor } as CSSProperties}
        aria-label={`More actions for ${event.name}`}
      >
        <Icon name='ellipsis-vertical' className='size-5' />
      </button>
      <ul
        ref={menuRef}
        id={id}
        popover='auto'
        className='dropdown dropdown-end menu bg-base-100 rounded-box border border-slate-300 z-10 w-56 p-1.5 shadow-xl'
        style={{ positionAnchor: anchor } as CSSProperties}
      >
        {items.map((item, i) =>
          item === 'divider' ? (
            <li key={i} className='my-1 border-t border-slate-300' role='separator' />
          ) : (
            <li key={item.label}>
              <button
                className={item.danger ? 'text-red-700' : ''}
                onClick={() => {
                  menuRef.current?.hidePopover();
                  item.onClick();
                }}
              >
                <Icon name={item.icon} className={`size-4 ${item.danger ? '' : 'text-base-content/70'}`} />
                {item.label}
              </button>
            </li>
          )
        )}
      </ul>
    </div>
  );
}

// One event in the list (#116): its name (which opens it), the user's role when they aren't the owner, its tags and
// one line on where it stands; then the one thing to do next and, for owners and admins, a menu to manage it.
export const EventRow = memo(({ event }: { event: Snapshot<PBEEvent> }) => {
  const valt = useEventsValt();
  const { tags: selectedTags } = useSnapshot(valt.store);
  const canManage = event.roleId === 'owner' || event.roleId === 'admin';
  const action = eventAction(event);
  const status = event.archivedAt
    ? { icon: 'archive-box' as IconName, color: 'text-base-content/70' }
    : STATUS_ICONS[eventStatus(event).tone];
  const selected = new Set(selectedTags.map((t) => t.toLocaleLowerCase()));

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error: unknown) {
      alertModal.open((error as Error).message);
    }
  };

  const handleRename = () =>
    run(async () => {
      const name = await eventNameModal.open(event.name);

      if (name && name !== event.name) {
        await valt.renameEvent(event.id, name);
      }
    });

  const handleDuplicate = () =>
    run(async () => {
      const name = await eventNameModal.open();

      if (name) {
        await valt.duplicateEvent(event.id, name);
      }
    });

  const handleTags = () =>
    run(async () => {
      const tags = await eventTagsModal.open({
        eventName: event.name,
        tags: event.tags,
        suggestions: allTags(valt.store.events)
      });

      if (tags) {
        await valt.setTags(event.id, tags);
      }
    });

  const handleDelete = () =>
    run(async () => {
      const confirmed = await confirmModal.open(
        `Are you sure you want to delete the event "${event.name}"? This action cannot be undone.`
      );

      if (confirmed) {
        await valt.deleteEvent(event.id);
      }
    });

  const menu: MenuItem[] = [
    { label: 'Rename', icon: 'pencil-square', onClick: handleRename },
    { label: 'Duplicate', icon: 'document-duplicate', onClick: handleDuplicate },
    { label: 'Edit tags', icon: 'tag', onClick: handleTags },
    {
      label: 'Import event file',
      icon: 'arrow-down-tray',
      onClick: () => void importEventFile(() => valt.init(), { id: event.id, name: event.name })
    },
    { label: 'Export event file', icon: 'arrow-up-tray', onClick: () => void exportEventFile(event.id) },
    {
      label: event.archivedAt ? 'Unarchive' : 'Archive',
      icon: 'archive-box',
      onClick: () => run(() => valt.setArchived(event.id, !event.archivedAt))
    },
    ...(event.roleId === 'owner'
      ? ([
          'divider',
          { label: 'Delete event', icon: 'trash', onClick: handleDelete, danger: true }
        ] satisfies MenuItem[])
      : [])
  ];

  return (
    <li
      className={`rounded-box border border-slate-300 p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${
        event.archivedAt ? 'bg-slate-100' : 'bg-base-100'
      }`}
    >
      <div className='flex flex-col gap-2 min-w-0'>
        <div className='flex flex-wrap items-center gap-2'>
          <h3 className='text-lg font-semibold min-w-0 break-words'>
            {/* Judges have no event home page: the name opens Grade. */}
            <a href={eventUrl(event.id, event.roleId === 'judge' ? 'grade' : undefined)} className='link link-hover'>
              {event.name}
            </a>
          </h3>
          {event.roleId !== 'owner' && (
            <span className='rounded-full bg-slate-200 text-slate-900 text-xs font-semibold px-2.5 py-0.5 capitalize'>
              {event.roleId}
            </span>
          )}
        </div>

        {event.tags.length > 0 && (
          <ul className='flex flex-wrap items-center gap-1.5' aria-label='Tags'>
            {event.tags.map((tag) => {
              const isSelected = selected.has(tag.toLocaleLowerCase());

              return (
                <li key={tag}>
                  <TagPill
                    tag={tag}
                    selected={isSelected}
                    title={isSelected ? `Stop filtering by “${tag}”` : `Show events tagged “${tag}”`}
                    onClick={() => valt.toggleTag(tag)}
                  />
                </li>
              );
            })}
          </ul>
        )}

        <p className='flex items-center gap-1.5 text-sm text-base-content/80 tabular-nums'>
          <Icon name={status.icon} className={`size-5 flex-none ${status.color}`} />
          <span>{eventStatusLine(event)}</span>
        </p>
      </div>

      <div className='flex flex-wrap items-center gap-2 shrink-0'>
        <a
          className={`btn shadow-none ${ACTION_COLORS[action.tone]}`}
          href={eventUrl(event.id, action.page || undefined)}
        >
          <Icon name={action.icon} className='size-5' />
          {action.label}
        </a>
        {canManage && <ActionsMenu event={event} items={menu} />}
      </div>
    </li>
  );
});

EventRow.displayName = 'EventRow';
