import { useEffect, useRef, useState } from 'react';

// Keyboard shortcuts for the Run and Grade pages (#17), with a legend that `?` opens.
//
// Most shortcuts press one of the page's own buttons, found by its `data-shortcut` attribute: a key then works
// exactly when its button is on screen and enabled, so it can't do anything the page wouldn't let a click do.

export type Shortcut = {
  // KeyboardEvent.key values; a letter is lowercase, with 'Shift+' in front when Shift is held ('Shift+a').
  keys: string[];
  label: string;
  // The `data-shortcut` name of the button to press, or a function returning whether it did something.
  action: string | ((event: KeyboardEvent) => boolean);
  // Elements the shortcut still works in, such as the Grade page's points boxes (a CSS selector); shortcuts never
  // work while typing anywhere else.
  allowIn?: string;
};

export type ShortcutGroup = { title: string; shortcuts: Shortcut[] };

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const PRESSABLE = 'button, a[href], summary, [role="button"], [role="menuitem"]';

// Presses the visible, enabled button marked `data-shortcut={name}`; false when there is none.
export const pressShortcutButton = (name: string, within: ParentNode = document) => {
  const button = within.querySelector<HTMLElement>(`[data-shortcut="${name}"]:not(:disabled)`);

  if (!button || button.getClientRects().length === 0) {
    return false;
  }

  button.click();

  return true;
};

const keyName = (event: KeyboardEvent) =>
  event.key.length === 1 && /[a-z]/i.test(event.key)
    ? `${event.shiftKey ? 'Shift+' : ''}${event.key.toLowerCase()}`
    : event.key;

const KEY_LABELS: Record<string, string> = {
  ' ': 'Space',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Backspace: '⌫'
};

const keyLabel = (key: string) =>
  key
    .split('+')
    .map((part) => KEY_LABELS[part] ?? (part.length === 1 ? part.toUpperCase() : part))
    .join(' ');

function Legend({ groups, onClose }: { groups: ShortcutGroup[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  return (
    <dialog ref={ref} className='modal' aria-label='Keyboard shortcuts' onClose={onClose}>
      <div className='modal-box max-w-lg'>
        <h3 className='font-bold text-lg mb-3'>Keyboard shortcuts</h3>
        {groups.map((group) => (
          <section key={group.title} className='mb-4 last:mb-0'>
            <h4 className='text-sm font-semibold text-base-content/70 mb-1'>{group.title}</h4>
            <table className='table table-sm'>
              <tbody>
                {group.shortcuts.map((shortcut) => (
                  <tr key={shortcut.label}>
                    <td className='w-36 whitespace-nowrap'>
                      {shortcut.keys.map((key, index) => (
                        <span key={key}>
                          {index > 0 && <span className='mx-1 text-base-content/70'>or</span>}
                          <kbd className='kbd kbd-sm'>{keyLabel(key)}</kbd>
                        </span>
                      ))}
                    </td>
                    <td>{shortcut.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        <p className='text-sm text-base-content/70 mt-2'>
          Shortcuts work when their button is on screen, and not while you type in a box.
        </p>
        <div className='modal-action'>
          <form method='dialog'>
            <button className='btn btn-sm'>Close</button>
          </form>
        </div>
      </div>
      <form method='dialog' className='modal-backdrop'>
        <button aria-label='Close'>close</button>
      </form>
    </dialog>
  );
}

// Listens for the groups' keys on the page (pass a constant: a new array re-adds the listener) and returns the legend and the button that opens it.
export function useShortcuts(groups: ShortcutGroup[]) {
  const [legendOpen, setLegendOpen] = useState(false);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
        return;
      }

      const target = event.target instanceof Element ? event.target : null;

      if (event.key === '?') {
        if (!target?.closest(TYPING) || target.closest('dialog[aria-label="Keyboard shortcuts"]')) {
          event.preventDefault();
          setLegendOpen((open) => !open);
        }

        return;
      }

      // A modal (the legend, a confirmation) or an open menu takes the keys; tooltips (manual popovers) don't.
      if (document.querySelector('dialog[open]') || document.querySelector(':popover-open:not([popover="manual"])')) {
        return;
      }

      const key = keyName(event);

      for (const group of groups) {
        for (const shortcut of group.shortcuts) {
          if (!shortcut.keys.includes(key)) {
            continue;
          }

          if (target?.closest(TYPING) && !(shortcut.allowIn && target.closest(shortcut.allowIn))) {
            return;
          }

          // Enter on a focused button presses that button, as it always does.
          if (key === 'Enter' && target?.closest(PRESSABLE)) {
            return;
          }

          const done =
            typeof shortcut.action === 'string' ? pressShortcutButton(shortcut.action) : shortcut.action(event);

          // Space would also press a focused button, and arrows would scroll or change a number.
          if (done || key === ' ' || key.startsWith('Arrow')) {
            event.preventDefault();
          }

          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [groups]);

  const legend = legendOpen ? <Legend groups={groups} onClose={() => setLegendOpen(false)} /> : null;

  const legendButton = (
    <button
      className='btn btn-ghost btn-sm font-normal'
      // A floating tip (the page renders FloatingTip): daisyUI's was cut off at the window's edge.
      data-float-tip='Keyboard shortcuts'
      aria-label='Keyboard shortcuts'
      onClick={() => setLegendOpen(true)}
    >
      <kbd className='kbd kbd-sm'>?</kbd>
    </button>
  );

  return { legend, legendButton };
}
