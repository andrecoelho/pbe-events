// The out-of-date notice (#22). Every HTML route loads this before its app bundle, as a separate script, so the notice
// still shows when the bundle fails on an old browser. Below Tailwind CSS 4's floor (about Safari 16.4, Chrome 111,
// Firefox 128) the styling breaks: such a browser gets a dismissible banner asking to update it. The banner is styled
// inline (Tailwind is what's broken there), and this file sticks to old, plain JavaScript and DOM APIs.

import { browserIsOutdated, type CssApi } from '@/frontend/outdatedBrowser';

const DISMISSED_KEY = 'pbe-outdated-browser-dismissed';

function dismissed() {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function showBanner() {
  const banner = document.createElement('div');
  banner.setAttribute('role', 'alert');
  banner.style.cssText =
    'position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;align-items:center;gap:12px;' +
    'padding:10px 16px;background:#fde68a;color:#1f2937;border-bottom:1px solid #b45309;' +
    'font:16px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.2)';

  const text = document.createElement('span');
  text.style.cssText = 'flex:1';
  text.textContent = 'This browser is older than PBE Events supports; some things may not work. Please update it.';

  const close = document.createElement('button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  close.style.cssText =
    'flex:none;width:32px;height:32px;border:1px solid #92400e;border-radius:6px;background:transparent;' +
    'color:#1f2937;font-size:22px;line-height:1;cursor:pointer';
  close.addEventListener('click', function () {
    banner.remove();
    try {
      sessionStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Private browsing on an old Safari: it just shows again on the next load.
    }
  });

  banner.appendChild(text);
  banner.appendChild(close);
  document.body.appendChild(banner);
}

if (typeof document !== 'undefined' && browserIsOutdated(window.CSS as CssApi | undefined) && !dismissed()) {
  if (document.body) {
    showBanner();
  } else {
    document.addEventListener('DOMContentLoaded', showBanner);
  }
}
