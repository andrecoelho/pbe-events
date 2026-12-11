// Tables sorted by clicking a column header: ascending, then descending, then back to the table's own order.
import { Icon } from '@/frontend/components/Icon';
import { useState } from 'react';

export type Sort<C extends string> = { column: C; direction: 'asc' | 'desc' };

// What a click on `column`'s header does to `sort`.
export function nextSort<C extends string>(sort: Sort<C> | null, column: C): Sort<C> | null {
  if (sort?.column !== column) {
    return { column, direction: 'asc' };
  }

  return sort.direction === 'asc' ? { column, direction: 'desc' } : null;
}

// A sort kept in the component, for tables that hold all their rows.
export function useSort<C extends string>(initial: Sort<C> | null) {
  const [sort, setSort] = useState(initial);

  return [sort, (column: C) => setSort((current) => nextSort(current, column))] as const;
}

export type SortValue = string | number | null | undefined;

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

// `rows` in `sort`'s order (their own order without one), by each column's value. Missing values (null,
// undefined, '') come last either way; ties keep their order.
export function sortRows<T, C extends string>(
  rows: readonly T[],
  sort: Sort<C> | null,
  values: Record<C, (row: T) => SortValue>
): T[] {
  if (!sort) {
    return [...rows];
  }

  const value = values[sort.column];
  const sign = sort.direction === 'asc' ? 1 : -1;
  const missing = (v: SortValue) => v === null || v === undefined || v === '';

  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);

    if (missing(x) || missing(y)) {
      return Number(missing(x)) - Number(missing(y));
    }

    return sign * (typeof x === 'string' || typeof y === 'string' ? collator.compare(String(x), String(y)) : x! - y!);
  });
}

export function SortHeader<C extends string>({
  column,
  label,
  sort,
  onSort,
  className,
  title
}: {
  column: C;
  label: string;
  sort: Sort<C> | null;
  onSort: (column: C) => void;
  className?: string;
  title?: string;
}) {
  const direction = sort?.column === column ? sort.direction : null;

  return (
    <th
      className={className}
      title={title}
      aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined}
    >
      <button
        type='button'
        className='inline-flex items-center gap-1 cursor-pointer whitespace-nowrap hover:text-base-content'
        onClick={() => onSort(column)}
      >
        {label}
        <Icon
          name={direction === 'asc' ? 'chevron-up' : direction === 'desc' ? 'chevron-down' : 'chevron-up-down'}
          className={direction ? 'size-4' : 'size-4 opacity-60'}
        />
      </button>
    </th>
  );
}
