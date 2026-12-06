export type SortDirection = 'asc' | 'desc';

export interface SortRule {
  key: string;
  direction: SortDirection;
}

export type SortValue = string | number | boolean | null | undefined;

export type ColumnAccessorMap<T> = Record<string, (row: T) => SortValue>;

export const MAX_MULTI_SORT_COLUMNS = 3;

export function toggleMultiSort(
  currentRules: readonly SortRule[],
  columnKey: string,
  maxColumns: number = MAX_MULTI_SORT_COLUMNS,
): SortRule[] {
  const existingIndex = currentRules.findIndex((rule) => rule.key === columnKey);
  if (existingIndex === -1) {
    const next = [...currentRules, { key: columnKey, direction: 'asc' as const }];
    if (next.length > maxColumns) {
      return next.slice(next.length - maxColumns);
    }
    return next;
  }

  const current = currentRules[existingIndex];
  if (current.direction === 'asc') {
    return currentRules.map((rule, idx) =>
      idx === existingIndex ? { ...rule, direction: 'desc' as const } : rule,
    );
  }

  return currentRules.filter((_, idx) => idx !== existingIndex);
}

export function getColumnSortMeta(
  rules: readonly SortRule[],
  columnKey: string,
): {
  direction: SortDirection | null;
  priority: number | null;
  totalActive: number;
} {
  const idx = rules.findIndex((rule) => rule.key === columnKey);
  return {
    direction: idx >= 0 ? rules[idx].direction : null,
    priority: idx >= 0 ? idx + 1 : null,
    totalActive: rules.length,
  };
}

function isMissingSortValue(value: SortValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

export function compareSortValues(
  aVal: SortValue,
  bVal: SortValue,
  direction: SortDirection,
): number {
  const aMissing = isMissingSortValue(aVal);
  const bMissing = isMissingSortValue(bVal);

  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  let baseCmp = 0;
  if (typeof aVal === 'number' && typeof bVal === 'number') {
    baseCmp = aVal === bVal ? 0 : aVal < bVal ? -1 : 1;
  } else if (typeof aVal === 'boolean' && typeof bVal === 'boolean') {
    baseCmp = (aVal ? 1 : 0) - (bVal ? 1 : 0);
  } else {
    baseCmp = String(aVal).localeCompare(String(bVal), 'vi', {
      sensitivity: 'base',
      numeric: true,
    });
  }

  return direction === 'asc' ? baseCmp : -baseCmp;
}

export function sortRowsByMultiColumns<T>(
  rows: readonly T[],
  rules: readonly SortRule[],
  accessors: ColumnAccessorMap<T>,
): T[] {
  const activeRules = rules.filter(
    (rule) => typeof accessors[rule.key] === 'function',
  );
  if (activeRules.length === 0) {
    return [...rows];
  }

  return rows
    .map((row, originalIndex) => ({ row, originalIndex }))
    .sort((a, b) => {
      for (const rule of activeRules) {
        const getter = accessors[rule.key];
        const cmp = compareSortValues(
          getter(a.row),
          getter(b.row),
          rule.direction,
        );
        if (cmp !== 0) return cmp;
      }
      return a.originalIndex - b.originalIndex;
    })
    .map((entry) => entry.row);
}
