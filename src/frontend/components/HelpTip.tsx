import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '@/frontend/components/Icon';
import './HelpTip.css';

const supportsPopover = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;

// In-app help (#84): a small `?` button that opens a sentence or two and a "Learn more" link to the docs heading
// that explains it. The panel is a popover in the top layer, so a scrolling table or a modal can't clip it, and it
// closes on Escape, a click elsewhere, or the button again. Browsers without popovers get the same panel, toggled by
// the button.
export function HelpTip({ label, href, children }: { label: string; href: string; children: React.ReactNode }) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  // Beside the button, below it unless there's no room; hidden until placed so it never flashes elsewhere.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    const panel = panelRef.current;

    if (!open || !button || !panel) {
      return;
    }

    const place = () => {
      const anchor = button.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const left = Math.min(anchor.left + anchor.width / 2 - box.width / 2, innerWidth - box.width - 8);
      const below = anchor.bottom + 6;

      panel.style.left = `${Math.max(8, left)}px`;
      panel.style.top = `${below + box.height > innerHeight - 8 ? Math.max(8, anchor.top - box.height - 6) : below}px`;
      panel.style.visibility = 'visible';
    };

    place();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);

    return () => {
      panel.style.visibility = '';
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type='button'
        className='btn btn-ghost btn-circle btn-xs text-base-content/70 hover:text-base-content align-middle'
        aria-label={`Help: ${label}`}
        aria-expanded={open}
        popoverTarget={supportsPopover ? id : undefined}
        onClick={supportsPopover ? undefined : () => setOpen(!open)}
      >
        <Icon name='question-mark-circle' className='size-4' />
      </button>
      <div
        ref={panelRef}
        id={id}
        popover='auto'
        role='dialog'
        aria-label={label}
        className={`HelpTip ${!supportsPopover && !open ? 'hidden' : ''}`}
        onToggle={(e) => setOpen((e.nativeEvent as ToggleEvent).newState === 'open')}
      >
        <p className='font-semibold'>{label}</p>
        <div className='mt-1'>{children}</div>
        <a href={href} target='_blank' className='link link-primary inline-block mt-2'>
          Learn more
        </a>
      </div>
    </>
  );
}
