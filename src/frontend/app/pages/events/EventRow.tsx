import { plural, RUN_STATUS_LABEL, setupProblems } from '@/eventReadiness';
import { allTags } from '@/eventTags';
import { eventUrl } from '@/eventUrls';
import { exportEventFile, importEventFile } from '@/frontend/app/eventFileActions';
import { openPresenter } from '@/frontend/app/pages/event/EventLayout';
import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon, type IconName } from '@/frontend/components/Icon';
import { roleBadgeColors, roleGradients } from '@/frontend/utils/roleColors';
import { memo, useRef, type CSSProperties } from 'react';
import { eventNameModal } from './EventNameModal';
import { eventTagsModal } from './EventTagsModal';
import type { Snapshot } from 'valtio';
import { useEventsValt, type PBEEvent } from './eventValt';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

// 'no languages, no teams' → 'No languages, no teams'.
const sentence = (parts: string[]) => {
  const text = parts.join(', ');

  return text.charAt(0).toUpperCase() + text.slice(1);
};

// Under the name, for events that aren't archived: before the run, what it still needs or that it's ready (for
// judges, that it hasn't started); once it has started, its status.
function Status({ event }: { event: Snapshot<PBEEvent> }) {
  const { archivedAt, counts, runStatus } = event;

  if (archivedAt) {
    return null;
  }

  if (runStatus !== 'not_started') {
    return (
      <span className={`badge badge-sm ${runStatus === 'completed' ? 'badge-ghost' : 'badge-success'}`}>
        {RUN_STATUS_LABEL[runStatus]}
      </span>
    );
  }

  // Judges don't see what the event still needs.
  if (!counts) {
    return <span className='badge badge-sm badge-ghost'>{RUN_STATUS_LABEL[runStatus]}</span>;
  }

  const problems = setupProblems(counts);

  return problems.length === 0 ? (
    <span className='text-sm text-success'>Ready to run</span>
  ) : (
    <span className='text-sm text-base-content/70'>
      <Icon name='exclamation-triangle' className='size-4 inline -mt-0.5 mr-1 text-warning' />
      {sentence(problems)}
    </span>
  );
}

// One fact about the event, with an icon so the facts on a line don't run together.
const Detail = ({ icon, label, className = '' }: { icon: IconName; label: string; className?: string }) => (
  <li className={`flex items-center gap-1 ${className}`}>
    <Icon name={icon} className='size-4 opacity-70' />
    {label}
  </li>
);

// The line under the status: the event's size before the run, then the question on screen, the teams that joined
// and how far grading has got.
function Details({ event }: { event: Snapshot<PBEEvent> }) {
  const { archivedAt, counts, progress, runStatus } = event;

  if (archivedAt) {
    return null;
  }

  const live = runStatus === 'in_progress' || runStatus === 'paused';
  const allGraded = progress.questions > 0 && progress.questionsGraded === progress.questions;
  const items =
    runStatus === 'not_started' ? (
      counts ? (
        <>
          <Detail icon='light-bulb' label={plural(counts.questions, 'question')} />
          <Detail icon='user-group' label={plural(counts.teams, 'team')} />
          <Detail icon='scale' label={counts.judges === 0 ? 'No judges' : plural(counts.judges, 'judge')} />
        </>
      ) : (
        <Detail icon='light-bulb' label={plural(progress.questions, 'question')} />
      )
    ) : (
      <>
        {live && progress.currentQuestion !== null && (
          <Detail icon='play' label={`Question ${progress.currentQuestion} of ${progress.questions}`} />
        )}
        {live && counts && (
          <Detail icon='signal' label={`${counts.teamsJoined} of ${plural(counts.teams, 'team')} joined`} />
        )}
        {progress.questions > 0 && (
          <Detail
            icon='check'
            label={allGraded ? 'All graded' : `${progress.questionsGraded} of ${progress.questions} graded`}
            className={allGraded ? 'text-success' : ''}
          />
        )}
      </>
    );

  return <ul className='flex flex-wrap gap-x-4 gap-y-1 text-sm text-base-content/70 mt-1'>{items}</ul>;
}

type Shortcut = { label: string; icon: IconName; color: string; href?: string; onClick?: () => void };

// Shortcuts to the event's sections and to running it, with the old event cards' icons. The setup sections come
// first, in the event menu's order, then a divider and the run's pages, as in the event's tabs. Each group's colors
// are distinct hues at the same strength (600, stone 500), so no two icons in a group look alike.
function Actions({ event }: { event: Snapshot<PBEEvent> }) {
  const valt = useEventsValt();
  const canManage = event.roleId === 'owner' || event.roleId === 'admin';
  const button =
    'btn btn-ghost btn-sm btn-square tooltip hover:bg-base-content/5 hover:border-transparent [&:hover>svg]:brightness-75';

  const setup: Shortcut[] = [
    { label: 'Languages', icon: 'language', color: 'text-cyan-600', href: eventUrl(event.id, 'languages') },
    { label: 'Questions', icon: 'light-bulb', color: 'text-yellow-600', href: eventUrl(event.id, 'questions') },
    { label: 'Teams', icon: 'user-group', color: 'text-purple-600', href: eventUrl(event.id, 'teams') },
    {
      label: 'Intro slides',
      icon: 'chat-bubble-bottom-center-text',
      color: 'text-pink-600',
      href: eventUrl(event.id, 'slides')
    },
    { label: 'Permissions', icon: 'key', color: 'text-stone-500', href: eventUrl(event.id, 'permissions') },
    {
      label: 'Import event file',
      icon: 'arrow-down-tray',
      color: 'text-teal-600',
      onClick: () => void importEventFile(() => valt.init(), { id: event.id, name: event.name })
    },
    {
      label: 'Export event file',
      icon: 'arrow-up-tray',
      color: 'text-emerald-600',
      onClick: () => void exportEventFile(event.id)
    }
  ];

  const run: Shortcut[] = [
    { label: 'Run', icon: 'play-circle', color: 'text-green-600', href: eventUrl(event.id, 'run') },
    {
      label: 'Present',
      icon: 'presentation-chart-bar',
      color: 'text-indigo-600',
      onClick: () => openPresenter(event.id)
    },
    { label: 'Grade', icon: 'scale', color: 'text-orange-600', href: eventUrl(event.id, 'grade') },
    { label: 'Live connections', icon: 'signal', color: 'text-fuchsia-600', href: eventUrl(event.id, 'connections') },
    { label: 'Results', icon: 'chart-bar', color: 'text-sky-600', href: eventUrl(event.id, 'results') }
  ];

  const render = ({ label, icon, color, href, onClick }: Shortcut) => {
    const props = { className: `${button} ${color}`, 'data-tip': label, 'aria-label': label };
    const content = <Icon name={icon} className='size-5' />;

    return href ? (
      <a key={label} {...props} href={href}>
        {content}
      </a>
    ) : (
      <button key={label} {...props} onClick={onClick}>
        {content}
      </button>
    );
  };

  // Judges can only grade: one labeled button rather than a lone icon.
  if (!canManage) {
    return (
      <a
        className='btn btn-sm btn-ghost text-orange-600 hover:bg-base-content/5 hover:border-transparent max-sm:-ml-3'
        href={eventUrl(event.id, 'grade')}
      >
        <Icon name='scale' className='size-5' />
        Grade
      </a>
    );
  }

  return (
    // Each group wraps as a whole on narrow screens.
    <div className='flex flex-wrap items-center justify-end gap-y-1 max-sm:justify-start max-sm:-ml-2'>
      <div className='flex'>{setup.map(render)}</div>
      <div className='flex sm:border-l sm:border-base-300 sm:ml-1 sm:pl-1'>{run.map(render)}</div>
    </div>
  );
}

// One event in the list (#71): name (opens the event), status, role, shortcuts, creation date and, for owners and
// admins, a menu.
export const EventRow = memo(({ event }: { event: Snapshot<PBEEvent> }) => {
  const valt = useEventsValt();
  const menuRef = useRef<HTMLUListElement>(null);
  const canEdit = event.roleId === 'owner' || event.roleId === 'admin';
  const canDelete = event.roleId === 'owner';
  const menuId = `EventRow__menu-${event.id}`;
  const anchor = `--event-menu-${event.id}`;

  const run = async (action: () => Promise<void>) => {
    menuRef.current?.hidePopover();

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

  const handleArchive = () => run(() => valt.setArchived(event.id, !event.archivedAt));

  const handleDelete = () =>
    run(async () => {
      const confirmed = await confirmModal.open(
        `Are you sure you want to delete the event "${event.name}"? This action cannot be undone.`
      );

      if (confirmed) {
        await valt.deleteEvent(event.id);
      }
    });

  return (
    <li className='list-row items-center [&:not(:last-child)]:after:border-base-300'>
      <div
        className={`w-1.5 self-stretch rounded-full max-sm:row-span-2 ${roleGradients[event.roleId]}`}
        aria-hidden='true'
      />
      <div className='min-w-0'>
        <div className='flex items-center gap-2 min-w-0'>
          <a
            href={eventUrl(event.id)}
            className={`font-semibold text-lg link link-hover truncate ${event.archivedAt ? 'text-base-content/60' : ''}`}
          >
            {event.name}
          </a>
          {event.archivedAt && <span className='badge badge-sm badge-ghost flex-none'>Archived</span>}
        </div>
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <Status event={event} />
          {event.tags.length > 0 && (
            <ul className='flex flex-wrap gap-1' aria-label='Tags'>
              {event.tags.map((tag) => (
                <li key={tag}>
                  <button
                    className='badge badge-sm badge-outline cursor-pointer hover:badge-neutral'
                    title={`Show only events tagged “${tag}”`}
                    onClick={() => valt.setTagFilter(tag)}
                  >
                    {tag}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Details event={event} />
      </div>
      {/* Under the name on phones, so the name keeps the row's width. */}
      <div className='flex flex-col items-end gap-1 max-sm:row-start-2 max-sm:col-start-2 max-sm:items-start'>
        <Actions event={event} />
        <div className='flex items-center gap-3'>
          <span className={`badge badge-sm capitalize w-16 ${roleBadgeColors[event.roleId]}`}>{event.roleId}</span>
          <span className='text-sm text-base-content/60 whitespace-nowrap hidden sm:inline'>
            Created {dateFormat.format(new Date(event.createdAt))}
          </span>
        </div>
      </div>
      {canEdit ? (
        // One grid cell for the button and its menu (the menu shows in the top layer).
        <div className='flex'>
          <button
            className='btn btn-ghost btn-sm btn-square'
            popoverTarget={menuId}
            style={{ anchorName: anchor } as CSSProperties}
            aria-label={`Actions for ${event.name}`}
          >
            <Icon name='chevron-down' className='size-4' />
          </button>
          <ul
            ref={menuRef}
            id={menuId}
            popover='auto'
            className='dropdown dropdown-end menu bg-base-100 rounded-box z-10 w-40 p-2 shadow'
            style={{ positionAnchor: anchor } as CSSProperties}
          >
            <li>
              <button onClick={handleRename}>Rename</button>
            </li>
            <li>
              <button onClick={handleDuplicate}>Duplicate</button>
            </li>
            <li>
              <button onClick={handleTags}>Edit tags</button>
            </li>
            <li>
              <button onClick={handleArchive}>{event.archivedAt ? 'Unarchive' : 'Archive'}</button>
            </li>
            {canDelete && (
              <li>
                <button className='text-error' onClick={handleDelete}>
                  Delete
                </button>
              </li>
            )}
          </ul>
        </div>
      ) : (
        <span className='w-8' />
      )}
    </li>
  );
});

EventRow.displayName = 'EventRow';
