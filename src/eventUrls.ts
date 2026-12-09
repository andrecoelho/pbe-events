// The organizer app's URLs. The app lives under /app (#80); every page of an event under /app/events/:id/<section> (#15).
// Shared by the server (redirecting the old URLs) and the organizer app (routes, links and the event menu).

export const APP_PATH = '/app';

// The signed-out pages for creating an account and asking for a password reset link, outside /app.
export const SIGNUP_PATH = '/signup';
export const FORGOT_PASSWORD_PATH = '/forgot-password';

// An app page's URL: appUrl('/settings') is /app/settings, appUrl() the events list.
export function appUrl(path = '') {
  return `${APP_PATH}${path}`;
}

export const EVENT_SECTIONS = [
  'languages',
  'questions',
  'teams',
  'permissions',
  'run',
  'connections',
  'grade',
  'results'
] as const;

export type EventSection = (typeof EVENT_SECTIONS)[number];

// /app/events/:id, or one of its sections.
export function eventUrl(eventId: string, section?: EventSection) {
  return appUrl(section ? `/events/${eventId}/${section}` : `/events/${eventId}`);
}

// The event id in /app/events/:id and /app/events/:id/<section>, or undefined.
export function eventIdFromPath(pathname: string) {
  return pathname.match(/^\/app\/events\/([^/]+)(?:\/[^/]*)?\/?$/)?.[1];
}

// Event pages from before the workspace (/questions/:id, #15).
const LEGACY_EVENT_PATH = new RegExp(`^/(${EVENT_SECTIONS.join('|')})/([^/]+)/?$`);

// App pages from before the app moved under /app (#80).
const PRE_APP_PATH = /^\/(events|settings|admin)(\/|$)/;

// Where an app page's old URL moved to, or null for any other path. Old links and bookmarks keep working.
export function movedAppUrl(pathname: string) {
  const legacy = pathname.match(LEGACY_EVENT_PATH);

  if (legacy) {
    return eventUrl(legacy[2]!, legacy[1] as EventSection);
  }

  return PRE_APP_PATH.test(pathname) ? appUrl(pathname) : null;
}
