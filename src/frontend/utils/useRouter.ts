import { type ElementType, useMemo } from 'react';
import { proxy, useSnapshot } from 'valtio';

interface RouterStore {
  page: ElementType;
}

const NotFound = () => null;

export type Routes = Map<RegExp, ElementType>;

export const useRouter = (routes: Routes) => {
  const routerStore = useMemo(() => {
    const store = proxy<RouterStore>({ page: NotFound });

    const pageFor = (url: URL) => {
      for (const [pattern, component] of routes) {
        if (pattern.test(url.pathname)) {
          return component;
        }
      }
    };

    const setView = (url: URL) => {
      store.page = pageFor(url) ?? NotFound;
    };

    // Links to pages outside these routes (/, the team and presenter pages) load from the server.
    const isOwnPage = (url: URL) => url.origin === window.location.origin && pageFor(url) !== undefined;

    if (window.navigation && window.navigation.addEventListener) {
      // Modern Navigation API (Chrome, Edge, etc.)
      const handleNavigate = (event: any) => {
        if (event.downloadRequest !== null) {
          return;
        }

        const url = new URL(event.destination.url);

        if (event.navigationType === 'reload' || !isOwnPage(url)) {
          return;
        }

        event.intercept({
          handler() {
            setView(url);
          }
        });
      };

      window.navigation.addEventListener('navigate', handleNavigate);
    } else {
      // Fallback for browsers without Navigation API (Safari, Firefox, etc.)
      // Handle back/forward navigation
      const handlePopState = () => {
        setView(new URL(window.location.href));
      };

      window.addEventListener('popstate', handlePopState);

      // Intercept link clicks for same-origin navigation
      const handleClick = (event: MouseEvent) => {
        const target = (event.target as HTMLElement).closest('a');

        if (!target) return;

        const href = target.getAttribute('href');
        if (!href) return;

        // Ignore external links, modified clicks, and download links
        if (
          target.target === '_blank' ||
          target.hasAttribute('download') ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }

        try {
          const url = new URL(href, window.location.href);

          // Only intercept navigation to this app's pages
          if (!isOwnPage(url)) {
            return;
          }

          event.preventDefault();

          // Update URL and view
          if (url.href !== window.location.href) {
            window.history.pushState({}, '', url.href);
            setView(url);
          }
        } catch {
          // Invalid URL, let browser handle it
        }
      };

      document.addEventListener('click', handleClick);
    }

    setView(new URL(window.location.href));

    return store;
  }, [routes]);

  const page = useSnapshot(routerStore).page as ElementType;

  return page;
};
