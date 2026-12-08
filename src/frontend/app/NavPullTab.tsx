import { useAppValt } from '@/frontend/app/appValt';
import { useEffect, type ButtonHTMLAttributes } from 'react';
import { useSnapshot } from 'valtio';

// A short pull tab hanging from the bottom edge of a bar (#104), for auto-hiding the navigation. `className` places
// it, `color` matches the bar it hangs from, and `edge` puts it flush against the right edge. The button is taller
// than the tab looks, for fingers.
export const PullTab = ({
  className,
  color,
  edge,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { className: string; color: string; edge?: boolean }) => (
  <button
    className={`group absolute h-6 w-20 flex ${edge ? 'justify-end' : 'justify-center'} items-start cursor-pointer focus-visible:outline-none ${className}`}
    title={props['aria-label']}
    {...props}
  >
    <span
      className={`h-3 w-14 ${edge ? 'rounded-bl-lg' : 'rounded-b-lg'} ${color} shadow-md flex items-end justify-center pb-0.5 transition-all duration-150 group-hover:h-4 group-focus-visible:h-4 group-focus-visible:outline-2 group-focus-visible:outline-primary motion-reduce:transition-none`}
    >
      <span className='h-1 w-6 rounded-full bg-base-content/60' />
    </span>
  </button>
);

// The tab that turns auto-hide on, for a bar under the navbar (the event's section tabs): while it's shown, the
// navbar leaves its own tab out.
export const NavHideTab = ({ color }: { color: string }) => {
  const appValt = useAppValt();
  const snap = useSnapshot(appValt.store);

  useEffect(() => {
    appValt.setNavHideTabInPage(true);

    return () => appValt.setNavHideTabInPage(false);
  }, [appValt]);

  if (snap.navAutoHide) {
    return null;
  }

  return (
    <PullTab
      className='top-full right-0 z-10'
      color={color}
      edge
      aria-label='Hide the navigation'
      onClick={() => appValt.setNavAutoHide(true)}
    />
  );
};
