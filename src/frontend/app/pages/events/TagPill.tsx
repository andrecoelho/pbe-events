import { Icon } from '@/frontend/components/Icon';
import { tagColors } from '@/tagColors';
import { createContext, useContext, type ReactNode } from 'react';

// The colors of the user's tags, provided by the events page so tags seen together get different colors.
export const TagColorsContext = createContext(tagColors([]));

// A tag in its color (#116). With onClick it is a button: a selected one shows a check and a border.
export function TagPill({
  tag,
  selected = false,
  size = 'sm',
  title,
  onClick,
  children
}: {
  tag: string;
  selected?: boolean;
  size?: 'sm' | 'md';
  title?: string;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const { pill, ring } = useContext(TagColorsContext)(tag);
  const sizing = size === 'md' ? 'text-sm px-3 py-1' : 'text-xs px-2 py-0.5';
  const className = `inline-flex items-center gap-1 rounded-full border font-medium whitespace-nowrap ${sizing} ${pill} ${
    selected ? ring : 'border-transparent'
  }`;

  if (!onClick) {
    return <span className={className}>{tag}</span>;
  }

  return (
    <button
      type='button'
      className={`${className} cursor-pointer hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2`}
      aria-pressed={selected}
      title={title}
      onClick={onClick}
    >
      {selected && <Icon name='check' className='size-3.5' />}
      {tag}
      {children}
    </button>
  );
}
