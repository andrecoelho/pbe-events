import logo from '@/assets/PBE-logo_600px.png';
import { useAppValt } from '@/frontend/app/appValt';
import { sectionLabel } from '@/frontend/app/pages/event/EventLayout';
import { EVENT_SECTIONS, eventIdFromPath, eventUrl, type EventSection } from '@/eventUrls';
import { alertModal } from '@/frontend/components/AlertModal';
import { Avatar } from '@/frontend/components/Avatar';
import { PullTab } from '@/frontend/app/NavPullTab';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ToggleEvent
} from 'react';
import { useSnapshot } from 'valtio';

// The navbar's title, from the page's path: a breadcrumb on event pages, otherwise "PBE <page>".
const NavTitle = ({ pathname }: { pathname: string }) => {
  const snap = useSnapshot(useAppValt().store);
  const eventId = eventIdFromPath(pathname);

  if (!eventId) {
    const page =
      pathname.replace(/\/$/, '') === '/app'
        ? 'Events'
        : pathname.startsWith('/app/admin')
          ? 'Admin'
          : pathname.startsWith('/app/settings')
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
          <a href='/app'>Events</a>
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

// How long the pointer can be away from an auto-hidden navigation before it slides back up.
const HIDE_DELAY_MS = 300;

// The page's path comes in as a prop so the navbar re-renders when App moves to another page.
export const NavBar = memo(({ pathname }: { pathname: string }) => {
  const appValt = useAppValt();
  const snap = useSnapshot(appValt.store);
  const menuRef = useRef<HTMLUListElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const autoHide = snap.navAutoHide;
  // Auto-hide (#104): whether the bar is down. The handle, focus or a tap brings it down; the pointer leaving, a
  // click on something in it, or a tap elsewhere sends it back up.
  const [revealed, setRevealed] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const menuOpen = useRef(false);
  // After a click hides the bar, the handle may now sit under the pointer: it waits for the pointer to leave first.
  const ignoreHover = useRef(false);

  const reveal = () => {
    clearTimeout(hideTimer.current);
    setRevealed(true);
  };

  const hide = () => {
    clearTimeout(hideTimer.current);

    // The profile menu keeps the bar down while it's open.
    if (!menuOpen.current) {
      setRevealed(false);
    }
  };

  const hideAfterClick = () => {
    clearTimeout(hideTimer.current);
    ignoreHover.current = true;
    setRevealed(false);
  };

  // A tap (or click) outside the bar hides it: tablets have no pointer to move away.
  useEffect(() => {
    if (!autoHide || !revealed) {
      return;
    }

    const handlePointerDown = (event: globalThis.PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        clearTimeout(hideTimer.current);
        setRevealed(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);

    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [autoHide, revealed]);

  // The pointer moving anywhere off the handle lets the handle work again. (A leave event isn't enough: the profile
  // menu closing under the pointer sends none.)
  useEffect(() => {
    if (!autoHide) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent) => {
      if (ignoreHover.current && !(event.target as Element).closest?.('[data-nav-handle]')) {
        ignoreHover.current = false;
      }
    };

    document.addEventListener('pointermove', handlePointerMove);

    return () => document.removeEventListener('pointermove', handlePointerMove);
  }, [autoHide]);

  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const closeMenu = () => menuRef.current?.hidePopover();

  const handleMenuToggle = (event: ToggleEvent) => {
    menuOpen.current = event.newState === 'open';

    if (!menuOpen.current && !wrapperRef.current?.matches(':hover, :focus-within')) {
      hide();
    }
  };

  const handleToggleAutoHide = () => {
    appValt.setNavAutoHide(!autoHide);
    hideAfterClick();
  };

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

  // With auto-hide on, a link or a menu item does its job and the bar goes back up; the menu button only opens the
  // menu, and the auto-hide button and the handle handle themselves.
  const handleClick = (event: MouseEvent) => {
    const target = (event.target as Element).closest('a, button');

    if (autoHide && target && !target.matches('[popovertarget], [data-auto-hide], [data-nav-handle]')) {
      hideAfterClick();
    }
  };

  const handlePointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (autoHide && event.pointerType === 'mouse') {
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(hide, HIDE_DELAY_MS);
    }
  };

  const handleHandleHover = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && !ignoreHover.current) {
      reveal();
    }
  };

  const handleBlur = (event: FocusEvent) => {
    if (!wrapperRef.current?.contains(event.relatedTarget as Node) && !wrapperRef.current?.matches(':hover')) {
      hide();
    }
  };

  const hidden = autoHide && !revealed;

  return (
    <div
      ref={wrapperRef}
      // Auto-hidden, the bar floats over the page (which gets its height) and lets clicks through around it.
      className={autoHide ? 'absolute inset-x-0 top-0 z-20 pointer-events-none' : 'relative z-10'}
      onPointerEnter={() => clearTimeout(hideTimer.current)}
      onPointerLeave={handlePointerLeave}
      onFocus={autoHide ? reveal : undefined}
      onBlur={autoHide ? handleBlur : undefined}
      onClick={handleClick}
    >
      {autoHide && (
        <>
          {/* The handle: a strip along the top edge, and a tab with a chevron that can be tapped or focused. */}
          <div
            className='absolute inset-x-0 top-0 h-2 pointer-events-auto'
            data-nav-handle
            onPointerEnter={handleHandleHover}
          />
          <PullTab
            className='top-0 left-1/2 -translate-x-1/2 pointer-events-auto'
            color='bg-base-300'
            data-nav-handle
            aria-label='Show the navigation'
            aria-expanded={revealed}
            onPointerEnter={handleHandleHover}
            onClick={reveal}
          />
        </>
      )}
      <div
        className={`navbar relative bg-base-300 pointer-events-auto transition-transform duration-200 motion-reduce:transition-none ${
          hidden ? '-translate-y-full' : 'shadow-md'
        }`}
        inert={hidden}
      >
        {/* The tab that turns auto-hide on (or, in the revealed bar, off), far right under the bar. */}
        {!hidden && (autoHide || !snap.navHideTabInPage) && (
          <PullTab
            className='top-full right-0'
            color='bg-base-300'
            edge
            data-auto-hide
            aria-label={autoHide ? 'Keep the navigation shown' : 'Hide the navigation'}
            aria-pressed={autoHide}
            onClick={handleToggleAutoHide}
          />
        )}
        <a href='/app' className='flex-none'>
          <img src={logo} className='h-8' />
        </a>
        <NavTitle pathname={pathname} />
        <div className='flex-1' />
        <div className='flex-none flex items-center gap-1'>
          <a href='/docs' target='_blank' className='btn btn-ghost btn-sm'>
            Docs
          </a>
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
            onToggle={handleMenuToggle}
          >
            <li>
              <a href='/app/settings' onClick={closeMenu}>
                Settings
              </a>
            </li>
            {snap.user.isEventAdmin && (
              <li>
                <a href='/app/admin' onClick={closeMenu}>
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
    </div>
  );
});

NavBar.displayName = 'NavBar';
