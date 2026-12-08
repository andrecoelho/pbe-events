import logo from '@/assets/PBE-logo_600px.png';
import { useAppValt } from '@/frontend/app/appValt';
import { sectionLabel } from '@/frontend/app/pages/event/EventLayout';
import { EVENT_SECTIONS, eventIdFromPath, eventUrl, type EventSection } from '@/eventUrls';
import { alertModal } from '@/frontend/components/AlertModal';
import { Avatar } from '@/frontend/components/Avatar';
import { memo, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { useSnapshot } from 'valtio';

// The navbar's title, from the page's path: a breadcrumb on event pages, otherwise "PBE <page>".
const NavTitle = ({ pathname }: { pathname: string }) => {
  const snap = useSnapshot(useAppValt().store);
  const eventId = eventIdFromPath(pathname);

  if (!eventId) {
    const page =
      pathname === '/'
        ? 'Events'
        : pathname.startsWith('/admin')
          ? 'Admin'
          : pathname.startsWith('/settings')
            ? 'Settings'
            : null;

    return <h1 className='text-2xl font-bold ml-4'>{page ? `PBE ${page}` : 'PBE'}</h1>;
  }

  const event = snap.currentEvent?.id === eventId ? snap.currentEvent : null;
  const last = pathname.replace(/\/$/, '').split('/').at(-1) as EventSection;
  const section = EVENT_SECTIONS.includes(last) ? last : null;

  return (
    <nav aria-label='Breadcrumbs' className='breadcrumbs text-lg ml-4 py-0 min-w-0'>
      <ul>
        <li>
          <a href='/'>Events</a>
        </li>
        {event && (
          <li className='min-w-0'>
            {/* Judges have no event home page (only Grade). */}
            {section && event.roleId !== 'judge' ? (
              <a href={eventUrl(eventId)} className='truncate max-w-64 inline-block' title={event.name}>
                {event.name}
              </a>
            ) : (
              <span aria-current='page' className='truncate max-w-64 inline-block' title={event.name}>
                {event.name}
              </span>
            )}
          </li>
        )}
        {event && section && (
          <li>
            {/* The section's name is the page's heading. */}
            <h1 aria-current='page' className='font-bold'>
              {sectionLabel(section)}
            </h1>
          </li>
        )}
      </ul>
    </nav>
  );
};

// The page's path comes in as a prop so the navbar re-renders when App moves to another page.
export const NavBar = memo(({ pathname }: { pathname: string }) => {
  const appValt = useAppValt();
  const snap = useSnapshot(appValt.store);
  const menuRef = useRef<HTMLUListElement>(null);

  const closeMenu = () => menuRef.current?.hidePopover();

  const handleLogout = async (event: MouseEvent | KeyboardEvent) => {
    if ('key' in event && event.key === 'Tab') {
      return;
    }

    event.preventDefault();

    const result = await appValt.logout();

    if (!result.ok) {
      alertModal.open(`Couldn’t log out. ${result.error}`);
    }
  };

  return (
    <div className='navbar bg-base-300 shadow-md z-10'>
      <a href='/' className='flex-none'>
        <img src={logo} className='h-8' />
      </a>
      <NavTitle pathname={pathname} />
      <div className='flex-1' />
      <div className='flex-none'>
        <button
          className='btn btn-ghost btn-circle'
          popoverTarget='NavBar__profile-menu'
          style={{ anchorName: '--profile-menu-anchor' } as CSSProperties}
        >
          <Avatar user={snap.user} size='md' />
        </button>
        <ul
          ref={menuRef}
          className='dropdown dropdown-end menu menu-sm bg-base-100 rounded-box z-10 mt-1 w-52 p-2 shadow'
          id='NavBar__profile-menu'
          popover='auto'
          style={{ positionAnchor: '--profile-menu-anchor' } as CSSProperties}
        >
          <li>
            <a href='/settings' onClick={closeMenu}>
              Settings
            </a>
          </li>
          {snap.user.isEventAdmin && (
            <li>
              <a href='/admin' onClick={closeMenu}>
                Admin
              </a>
            </li>
          )}
          <li>
            <button
              onClick={(e) => {
                closeMenu();
                handleLogout(e);
              }}
              onKeyDown={handleLogout}
            >
              Logout
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
});

NavBar.displayName = 'NavBar';
