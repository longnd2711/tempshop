import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getColumnSortMeta,
  sortRowsByMultiColumns,
  toggleMultiSort,
  type ColumnAccessorMap,
  type SortRule,
} from './tableSort';

interface SampleRow {
  id: string;
  group: string;
  score: number | null;
  active: boolean;
  code: string;
}

const ACCESSORS: ColumnAccessorMap<SampleRow> = {
  group: (r) => r.group,
  score: (r) => r.score,
  active: (r) => r.active,
  code: (r) => r.code,
  id: (r) => r.id,
};

test('toggleMultiSort cycles asc -> desc -> none and limits to 3 columns', () => {
  let rules: SortRule[] = [];

  // Column A: none -> asc
  rules = toggleMultiSort(rules, 'group');
  assert.deepEqual(rules, [{ key: 'group', direction: 'asc' }]);

  // Column A: asc -> desc
  rules = toggleMultiSort(rules, 'group');
  assert.deepEqual(rules, [{ key: 'group', direction: 'desc' }]);

  // Add B and C (total 3 active)
  rules = toggleMultiSort(rules, 'score');
  rules = toggleMultiSort(rules, 'active');
  assert.deepEqual(rules, [
    { key: 'group', direction: 'desc' },
    { key: 'score', direction: 'asc' },
    { key: 'active', direction: 'asc' },
  ]);

  assert.deepEqual(getColumnSortMeta(rules, 'group'), {
    direction: 'desc',
    priority: 1,
    totalActive: 3,
  });
  assert.deepEqual(getColumnSortMeta(rules, 'score'), {
    direction: 'asc',
    priority: 2,
    totalActive: 3,
  });
  assert.deepEqual(getColumnSortMeta(rules, 'active'), {
    direction: 'asc',
    priority: 3,
    totalActive: 3,
  });

  // Adding a 4th column keeps max 3 columns (drops oldest primary)
  rules = toggleMultiSort(rules, 'code');
  assert.equal(rules.length, 3);
  assert.deepEqual(rules, [
    { key: 'score', direction: 'asc' },
    { key: 'active', direction: 'asc' },
    { key: 'code', direction: 'asc' },
  ]);

  // Toggle middle column asc -> desc preserves priority order
  rules = toggleMultiSort(rules, 'active');
  assert.deepEqual(rules, [
    { key: 'score', direction: 'asc' },
    { key: 'active', direction: 'desc' },
    { key: 'code', direction: 'asc' },
  ]);

  // Toggle middle column desc -> none removes it and shifts priority 3 -> 2
  rules = toggleMultiSort(rules, 'active');
  assert.deepEqual(rules, [
    { key: 'score', direction: 'asc' },
    { key: 'code', direction: 'asc' },
  ]);
  assert.equal(getColumnSortMeta(rules, 'code').priority, 2);
});

test('sortRowsByMultiColumns sorts stably with Vietnamese locale, numeric codes, and nulls-last', () => {
  const rows: SampleRow[] = [
    { id: '1', group: 'Bút bi', score: 10, active: false, code: 'ORD-10' },
    { id: '2', group: 'Áo bọc vở', score: 20, active: true, code: 'ORD-2' },
    { id: '3', group: 'Bút bi', score: null, active: true, code: 'ORD-3' },
    { id: '4', group: 'Bút bi', score: 5, active: true, code: 'ORD-1' },
    { id: '5', group: 'Bút bi', score: 5, active: false, code: 'ORD-4' },
  ];

  // Empty rules keeps exact input order
  assert.deepEqual(
    sortRowsByMultiColumns(rows, [], ACCESSORS).map((r) => r.id),
    ['1', '2', '3', '4', '5'],
  );

  // Multi-column sort: group asc, score asc (nulls last), code desc
  const rules: SortRule[] = [
    { key: 'group', direction: 'asc' },
    { key: 'score', direction: 'asc' },
    { key: 'code', direction: 'desc' },
  ];
  const sorted = sortRowsByMultiColumns(rows, rules, ACCESSORS);
  assert.deepEqual(
    sorted.map((r) => r.id),
    ['2', '5', '4', '1', '3'],
  );
});
