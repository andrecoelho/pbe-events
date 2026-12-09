import { Icon } from '@/frontend/components/Icon';
import { tagColors } from '@/tagColors';
import { createContext, useContext } from 'react';

// The colors of the user's tags, provided by the events page so tags seen together get different colors.
export const TagColorsContext = createContext(tagColors([]));

// A tag in its color (#116). With onClick it is a toggle: a selected one shows a navy ring set off by a white gap, so
// it shows around a navy tag too, and a check in a badge on its corner, so selecting it doesn't change its size.
export function TagPill({
  tag,
  selected = false,
  size = 'sm',
  title,
  onClick
}: {
  tag: string;
  selected?: boolean;
  size?: 'sm' | 'md';
  title?: string;
  onClick?: () => void;
}) {
  const { pill } = useContext(TagColorsContext)(tag);
  const sizing = size === 'md' ? 'min-h-9 px-3 py-1' : 'px-2.5 py-0.5';
  const ring = selected ? 'ring-2 ring-primary ring-offset-2 ring-offset-base-100' : '';
  const className = `inline-flex items-center gap-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${sizing} ${pill} ${ring}`;

  if (!onClick) {
    return <span className={className}>{tag}</span>;
  }

  return (
    <button
      type='button'
      className={`${className} relative cursor-pointer transition-colors ${selected ? '' : 'hover:brightness-110'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}
      aria-pressed={selected}
      title={title}
      onClick={onClick}
    >
      {selected && (
        <span className='absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-primary text-primary-content'>
          <Icon name='check' className='size-3' />
        </span>
      )}
      {tag}
    </button>
  );
}
