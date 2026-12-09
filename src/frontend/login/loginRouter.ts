import { useSyncExternalStore } from 'react';

export { FORGOT_PASSWORD_PATH, SIGNUP_PATH } from '@/eventUrls';

// The signed-out pages share one bundle: signing in (any app URL), /signup, /forgot-password and
// /reset-password/<token>. Moving between them changes the URL without reloading; the browser's back button works.

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('popstate', listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

// `state` rides along in the history entry, so it isn't in the URL (the email typed in the sign-in form).
export function navigate(path: string, state: Record<string, string> | null = null) {
  history.pushState(state, '', path);
  window.scrollTo(0, 0);

  for (const listener of listeners) {
    listener();
  }
}

export function useLoginPath() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}

// For links between these pages: a real link (opens in a new tab, shows its URL) that navigates in place on a plain
// click.
export function linkTo(path: string, state?: () => Record<string, string> | null) {
  return {
    href: path,
    onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }

      event.preventDefault();
      navigate(path, state?.() ?? null);
    }
  };
}
