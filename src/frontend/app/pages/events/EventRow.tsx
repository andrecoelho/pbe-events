import { allTags } from '@/eventTags';
import { eventUrl } from '@/eventUrls';
import { exportEventFile, importEventFile } from '@/frontend/app/eventFileActions';
import { openPresenter } from '@/frontend/app/pages/event/EventLayout';
import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon, type IconName } from '@/frontend/components/Icon';
import { memo, useRef, type CSSProperties, type ReactNode } from 'react';
import { useSnapshot, type Snapshot } from 'valtio';
import { eventAction, eventStatus, eventSummary, type StatusTone } from './eventCardView';
import { eventNameModal } from './EventNameModal';
import { eventTagsModal } from './EventTagsModal';
import { useEventsValt, type PBEEvent } from './eventValt';
import { TagPill } from './TagPill';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

// Each a pale fill with an 800/900 text on it (WCAG AA).
const STATUS_COLORS: Record<StatusTone, string> = {
  ready: 'bg-green-100 text-green-800',
  setup: 'bg-amber-100 text-amber-900',
  live: 'bg-red-100 text-red-800',
  paused: 'bg-orange-100 text-orange-900',
  grading: 'bg-sky-100 text-sky-800',
  done: 'bg-base-200 text-base-content/80'
};

// The user's role in the event, before its date. Pale fills with 900 text (WCAG AA).
const ROLE_COLORS: Record<PBEEvent['roleId'], string> = {
  owner: 'bg-emerald-100 text-emerald-900',
  admin: 'bg-sky-100 text-sky-900',
  judge: 'bg-amber-100 text-amber-900'
};

type MenuItem = { label: string; icon?: IconName; href?: string; onClick?: () => void; danger?: boolean } | 'divider';

// A button that opens a menu in the top layer, anchored under it.
function Menu({
  id,
  label,
  buttonClassName,
  children,
  items
}: {
  id: string;
  label: string;
  buttonClassName: string;
  children: ReactNode;
  items: MenuItem[];
}) {
  const menuRef = useRef<HTMLUListElement>(null);
  const anchor = `--${id}`;

  return (
    <div className='flex'>
      <button
        className={buttonClassName}
        popoverTarget={id}
        style={{ anchorName: anchor } as CSSProperties}
        aria-label={label}
      >
        {children}
      </button>
      <ul
        ref={menuRef}
        id={id}
        popover='auto'
        className='dropdown dropdown-end menu bg-base-100 rounded-box border border-base-300 z-10 w-52 p-2 shadow-lg'
        style={{ positionAnchor: anchor } as CSSProperties}
      >
        {items.map((item, i) => {
          if (item === 'divider') {
            return <li key={i} className='my-1 border-t border-base-300' role='separator' />;
          }

          const content = (
            <>
              {item.icon && <Icon name={item.icon} className='size-4' />}
              {item.label}
            </>
          );
          const className = item.danger ? 'text-red-700' : '';

          return (
            <li key={item.label}>
              {item.href ? (
                <a className={className} href={item.href} onClick={() => menuRef.current?.hidePopover()}>
                  {content}
                </a>
              ) : (
                <button
                  className={className}
                  onClick={() => {
                    menuRef.current?.hidePopover();
                    item.onClick?.();
                  }}
                >
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// One event in the list (#116): its name, status, tags and where it stands, then the user's role, its date, the one
// thing to do next, its sections and, for owners and admins, a menu to manage it.
export const EventRow = memo(({ event }: { event: Snapshot<PBEEvent> }) => {
  const valt = useEventsValt();
  const { tags: selectedTags } = useSnapshot(valt.store);
  const canManage = event.roleId === 'owner' || event.roleId === 'admin';
  const status = eventStatus(event);
  const action = eventAction(event);
  const summary = event.archivedAt ? '' : eventSummary(event);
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

  const sections: MenuItem[] = [
    { label: 'Languages', icon: 'language', href: eventUrl(event.id, 'languages') },
    { label: 'Questions', icon: 'light-bulb', href: eventUrl(event.id, 'questions') },
    { label: 'Teams', icon: 'user-group', href: eventUrl(event.id, 'teams') },
    { label: 'Permissions', icon: 'key', href: eventUrl(event.id, 'permissions') },
    'divider',
    { label: 'Run', icon: 'play-circle', href: eventUrl(event.id, 'run') },
    { label: 'Present', icon: 'presentation-chart-bar', onClick: () => openPresenter(event.id) },
    { label: 'Grade', icon: 'scale', href: eventUrl(event.id, 'grade') },
    { label: 'Live connections', icon: 'signal', href: eventUrl(event.id, 'connections') },
    { label: 'Results', icon: 'chart-bar', href: eventUrl(event.id, 'results') }
  ];

  const manage: MenuItem[] = [
    { label: 'Rename', icon: 'pencil-square', onClick: handleRename },
    { label: 'Duplicate', icon: 'document-duplicate', onClick: handleDuplicate },
    { label: 'Edit tags', icon: 'tag', onClick: handleTags },
    'divider',
    {
      label: 'Import event file',
      icon: 'arrow-down-tray',
      onClick: () => void importEventFile(() => valt.init(), { id: event.id, name: event.name })
    },
    { label: 'Export event file', icon: 'arrow-up-tray', onClick: () => void exportEventFile(event.id) },
    'divider',
    {
      label: event.archivedAt ? 'Unarchive' : 'Archive',
      icon: 'archive-box',
      onClick: () => run(() => valt.setArchived(event.id, !event.archivedAt))
    },
    ...(event.roleId === 'owner'
      ? [{ label: 'Delete', icon: 'trash', onClick: handleDelete, danger: true } satisfies MenuItem]
      : [])
  ];

  return (
    <li className='bg-base-100 rounded-box border border-base-300 p-5'>
      <div className='flex items-start justify-between gap-3'>
        <div className='flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0'>
          <a href={eventUrl(event.id)} className='text-lg font-semibold link link-hover break-words min-w-0'>
            {event.name}
          </a>
          {event.archivedAt && <span className='badge badge-sm border-0 bg-base-200 text-base-content'>Archived</span>}
        </div>
        {!event.archivedAt && (
          <span
            className={`flex-none inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-medium ${STATUS_COLORS[status.tone]}`}
          >
            {status.tone === 'live' && <span className='size-2 rounded-full bg-red-600 animate-pulse' />}
            {status.label}
          </span>
        )}
      </div>

      {event.tags.length > 0 && (
        <ul className='flex flex-wrap gap-1.5 mt-2' aria-label='Tags'>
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

      {summary && <p className='mt-2 text-base-content/80'>{summary}</p>}

      <div className='flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-base-300'>
        <div className='flex items-center gap-2 flex-1 min-w-0'>
          <span className={`badge badge-sm border-0 capitalize ${ROLE_COLORS[event.roleId]}`} title='Your role'>
            {event.roleId}
          </span>
          <span className='text-sm text-base-content/70 whitespace-nowrap'>
            Created {dateFormat.format(new Date(event.createdAt))}
          </span>
        </div>
        <a className='btn btn-primary btn-sm' href={eventUrl(event.id, action.page || undefined)}>
          <Icon name={action.icon} className='size-4' />
          {action.label}
        </a>
        {canManage && (
          <>
            <Menu
              id={`event-sections-${event.id}`}
              label={`Sections of ${event.name}`}
              buttonClassName='btn btn-sm'
              items={sections}
            >
              Sections
              <Icon name='chevron-down' className='size-4' />
            </Menu>
            <Menu
              id={`event-actions-${event.id}`}
              label={`Actions for ${event.name}`}
              buttonClassName='btn btn-ghost btn-sm btn-square'
              items={manage}
            >
              <Icon name='ellipsis-horizontal' className='size-5' />
            </Menu>
          </>
        )}
      </div>
    </li>
  );
});

EventRow.displayName = 'EventRow';
