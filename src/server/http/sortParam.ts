// A table's sort from ?sort= (one of `columns`) and dir=asc|desc; null without a known column.
export function readSort<C extends string>(
  params: URLSearchParams,
  columns: readonly C[]
): { column: C; direction: 'asc' | 'desc' } | null {
  const column = columns.find((c) => c === params.get('sort'));

  return column ? { column, direction: params.get('dir') === 'desc' ? 'desc' : 'asc' } : null;
}
