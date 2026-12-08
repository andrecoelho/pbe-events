import { useAppValt, type EventRoleId } from '@/frontend/app/appValt';
import { Icon } from '@/frontend/components/Icon';
import { NavHideTab } from '@/frontend/app/NavPullTab';
import { eventIdFromPath, eventUrl, type EventSection } from '@/eventUrls';
import { memo, useEffect, type ElementType } from 'react';
import { useSnapshot } from 'valtio';

export const MANAGERS: EventRoleId[] = ['owner', 'admin'];
const EVERYONE: EventRoleId[] = ['owner', 'admin', 'judge'];

// The event menu, in the order an event is prepared and then run. `group` starts a new group after a divider.
const SECTIONS: { id: EventSection; label: string; roles: EventRoleId[]; group?: boolean }[] = [
  { id: 'languages', label: 'Languages', roles: MANAGERS },
  { id: 'questions', label: 'Questions', roles: MANAGERS },
  { id: 'teams', label: 'Teams', roles: MANAGERS },
  { id: 'permissions', label: 'Permissions', roles: MANAGERS },
  { id: 'run', label: 'Run', roles: MANAGERS, group: true },
  { id: 'connections', label: 'Connections', roles: MANAGERS },
  { id: 'grade', label: 'Grade', roles: EVERYONE },
  { id: 'results', label: 'Results', roles: MANAGERS }
];

// The sections the role can open, for the menu and the event's landing page.
export const sectionsFor = (roleId: EventRoleId) => SECTIONS.filter((s) => s.roles.includes(roleId));

// A section's name in the menu and the navbar's breadcrumbs.
export const sectionLabel = (id: EventSection) => SECTIONS.find((s) => s.id === id)?.label ?? id;

// Opens the presenter screen in its own window.
export const openPresenter = (eventId: string) =>
  window.open(`/event-run/presenter?eventId=${eventId}`, '_blank', 'width=800,height=600,popup=yes');

// The event workspace's frame (#15): a menu of the event's sections and the section's page.
export const EventLayout = memo(({ section, Page }: { section: EventSection | null; Page: ElementType }) => {
  const appValt = useAppValt();
  const snap = useSnapshot(appValt.store);
  const eventId = eventIdFromPath(window.location.pathname) ?? '';
  const event = snap.currentEvent?.id === eventId ? snap.currentEvent : null;

  useEffect(() => {
    appValt.loadEvent(eventId);
  }, [appValt, eventId]);

  // Judges only grade: the event's home page sends them to Grade.
  const judgeOnHome = event?.roleId === 'judge' && section === null;

  useEffect(() => {
    if (judgeOnHome) {
      window.history.replaceState({}, '', eventUrl(eventId, 'grade'));
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [judgeOnHome, eventId]);

  const error = snap.currentEventError?.eventId === eventId ? snap.currentEventError.message : null;

  if (error) {
    return (
      <div className='flex-1 p-8'>
        <div role='alert' className='alert alert-error max-w-xl'>
          {error}
          <a className='link' href='/'>
            Back to events
          </a>
        </div>
      </div>
    );
  }

  if (!event || judgeOnHome) {
    return <div className='flex-1' />;
  }

  const sections = sectionsFor(event.roleId);
  const canPresent = MANAGERS.includes(event.roleId);

  // Judges have one page, so no menu.
  if (event.roleId === 'judge') {
    return (
      <div className='flex-1 min-h-0 flex flex-col'>
        <Page />
      </div>
    );
  }

  return (
    <div className='flex-1 min-h-0 flex flex-col'>
      {/* The breadcrumbs (#70) are in the navbar. */}
      <nav
        aria-label='Event'
        className='relative flex-none bg-base-200 px-8 border-b border-base-300 flex items-center gap-4'
      >
        <div role='tablist' className='tabs tabs-border flex-nowrap overflow-x-auto -ml-3 flex-1 min-w-0'>
          {sections.map((s) => (
            <a
              key={s.id}
              role='tab'
              href={eventUrl(eventId, s.id)}
              aria-current={s.id === section ? 'page' : undefined}
              className={`tab whitespace-nowrap ${s.group ? 'ml-4 border-l border-base-300' : ''} ${s.id === section ? 'tab-active' : ''}`}
            >
              {s.label}
            </a>
          ))}
        </div>
        {canPresent && (
          <button className='btn btn-ghost btn-sm flex-none text-amber-600' onClick={() => openPresenter(eventId)}>
            <Icon name='presentation-chart-bar' className='size-4' />
            Present
          </button>
        )}
        <NavHideTab color='bg-base-200' />
      </nav>
      <div className='flex-1 min-h-0 flex flex-col'>
        <Page />
      </div>
    </div>
  );
});

EventLayout.displayName = 'EventLayout';

// An event section's page inside the workspace frame, as its own component so each gets its own route.
export const inEventLayout = (section: EventSection, Page: ElementType) => {
  const Section = () => <EventLayout section={section} Page={Page} />;

  Section.displayName = `EventSection(${section})`;

  return Section;
};
