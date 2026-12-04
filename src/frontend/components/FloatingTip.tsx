import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './FloatingTip.css';

// Tooltips that the scroll area around a table can't clip: an element with data-float-tip shows its text above
// it, in the top layer, while it's hovered or focused. Looks like daisyUI's `tooltip tooltip-neutral`, which,
// drawn inside the element, gets cut off at the top of a scrolling table. Render one per page that uses them.
export function FloatingTip() {
  const ref = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [text, setText] = useState('');

  useEffect(() => {
    const show = (e: Event) => {
      const element = (e.target as Element | null)?.closest?.<HTMLElement>('[data-float-tip]') ?? null;

      setTarget(element);
    };

    const hide = (e: Event) => {
      const element = (e.target as Element | null)?.closest?.('[data-float-tip]');
      const next = (e as FocusEvent | PointerEvent).relatedTarget as Node | null;

      if (element && !element.contains(next)) {
        setTarget(null);
      }
    };

    document.addEventListener('pointerover', show);
    document.addEventListener('pointerout', hide);
    document.addEventListener('focusin', show);
    document.addEventListener('focusout', hide);

    return () => {
      document.removeEventListener('pointerover', show);
      document.removeEventListener('pointerout', hide);
      document.removeEventListener('focusin', show);
      document.removeEventListener('focusout', hide);
    };
  }, []);

  // Follows the text as it changes ("Copied!") and drops a target that leaves the page.
  useEffect(() => {
    if (!target) {
      return;
    }

    const update = () => (target.isConnected ? setText(target.dataset.floatTip ?? '') : setTarget(null));
    const observer = new MutationObserver(update);

    update();
    observer.observe(target, { attributes: true, attributeFilter: ['data-float-tip'] });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [target]);

  useLayoutEffect(() => {
    const tip = ref.current;

    if (!tip) {
      return;
    }

    if (!target || !text) {
      tip.hidePopover?.();
      return;
    }

    tip.showPopover?.();

    const place = () => {
      const anchor = target.getBoundingClientRect();
      const box = tip.getBoundingClientRect();

      const center = anchor.left + anchor.width / 2;
      // Centred on the target, but kept inside the window; the tail still points at the target's centre.
      const left = Math.min(Math.max(4, center - box.width / 2), Math.max(4, innerWidth - box.width - 4));

      tip.style.left = `${left}px`;
      tip.style.top = `${anchor.top - box.height - 8}px`;
      tip.style.setProperty('--tail', `${Math.min(Math.max(8, center - left), box.width - 8)}px`);
    };

    place();
    addEventListener('scroll', place, true);

    return () => removeEventListener('scroll', place, true);
  }, [target, text]);

  return (
    <div ref={ref} popover='manual' role='tooltip' className='FloatingTip'>
      {text}
    </div>
  );
}
