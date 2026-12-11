import { nextSort, sortRows } from '@/frontend/components/SortHeader';
import { describe, expect, test } from 'bun:test';

describe('table sorting', () => {
  test('a header click goes ascending, descending, then unsorted', () => {
    const asc = nextSort(null, 'name');

    expect(asc).toEqual({ column: 'name', direction: 'asc' });
    expect(nextSort(asc, 'name')).toEqual({ column: 'name', direction: 'desc' });
    expect(nextSort({ column: 'name', direction: 'desc' }, 'name')).toBeNull();
    expect(nextSort({ column: 'name', direction: 'desc' }, 'age')).toEqual({ column: 'age', direction: 'asc' });
  });

  test('rows sort by text (case and digits aware) or number, missing values last either way', () => {
    const rows = [
      { name: 'team 10', age: 3 },
      { name: 'Team 2', age: null },
      { name: '', age: 1 },
      { name: 'alpha', age: 2 }
    ];
    const values = { name: (r: (typeof rows)[number]) => r.name, age: (r: (typeof rows)[number]) => r.age };
    const names = (sort: Parameters<typeof sortRows>[1]) => sortRows(rows, sort, values).map((r) => r.name);

    expect(names(null)).toEqual(['team 10', 'Team 2', '', 'alpha']);
    expect(names({ column: 'name', direction: 'asc' })).toEqual(['alpha', 'Team 2', 'team 10', '']);
    expect(names({ column: 'name', direction: 'desc' })).toEqual(['team 10', 'Team 2', 'alpha', '']);
    expect(names({ column: 'age', direction: 'desc' })).toEqual(['team 10', 'alpha', '', 'Team 2']);
  });
});
