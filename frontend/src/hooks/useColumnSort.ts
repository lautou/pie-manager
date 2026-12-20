// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import type { SortByDirection } from '@patternfly/react-table';
import { compareText } from '../utils/compare';
import { ui } from '../theme/uiColors';

export type SortDir = 'asc' | 'desc';

/** A column is identified either by its index (PatternFly `Th`) or by a key (custom `<th>`). */
export type ColumnId = number | string;

/** Ascending-oriented comparison of two rows for the given column. */
export type ColumnCompare<T, C extends ColumnId = number> = (a: T, b: T, col: C) => number;

interface SortState<C extends ColumnId> {
  sortCol: C;
  sortDir: SortDir;
  /** PatternFly `Th sort={{ sortBy, onSort, columnIndex }}` props (index columns only). */
  sortBy: { index: C; direction: SortByDirection };
  onSort: (event: React.MouseEvent, col: C, direction: SortByDirection) => void;
  /** Custom-header click: same column flips the direction, another column sorts it ascending. */
  toggle: (col: C) => void;
  /** Custom-header indicator: ` ▲`/` ▼` on the sorted column, ` ⇅` on the others. */
  indicator: (col: C) => string;
  /** Custom-header style, highlighting the sorted column. */
  thStyle: (col: C) => React.CSSProperties;
}

interface ColumnSortResult<T, C extends ColumnId> extends SortState<C> {
  sorted: T[];
}

/**
 * The sort state alone — which column, which direction, and the header helpers for both
 * header styles — split out from useColumnSort below for the rare case where one sort state
 * drives several independently-rendered tables (e.g. AccountsSummaryPage's shared per-account
 * detail sort), which each then call applyColumnSort themselves.
 */
export function useSortState(defaultCol: number, defaultDir?: SortDir): SortState<number>;
export function useSortState<K extends string>(defaultCol: K, defaultDir?: SortDir): SortState<K>;
export function useSortState<C extends ColumnId>(defaultCol: C, defaultDir: SortDir = 'asc'): SortState<C> {
  return useSortCore(defaultCol, defaultDir);
}

/** useSortState's implementation, generic over the column id (overloads widen index literals). */
function useSortCore<C extends ColumnId>(defaultCol: C, defaultDir: SortDir): SortState<C> {
  const [sortCol, setSortCol] = useState<C>(defaultCol);
  const [sortDir, setSortDir] = useState<SortDir>(defaultDir);

  const onSort = (_: React.MouseEvent, col: C, direction: SortByDirection) => {
    setSortCol(col);
    setSortDir(direction as SortDir);
  };

  const toggle = (col: C) => {
    if (col === sortCol) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const indicator = (col: C) =>
    col === sortCol ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ' ⇅';

  const thStyle = (col: C): React.CSSProperties => ({
    padding: '6px 8px',
    textAlign: 'left',
    borderBottom: `1px solid ${ui.border.default}`,
    fontSize: '0.85rem',
    color: col === sortCol ? ui.text.link : ui.text.subtle,
    cursor: 'pointer',
    userSelect: 'none',
    whiteSpace: 'nowrap',
  });

  return {
    sortCol, sortDir, sortBy: { index: sortCol, direction: sortDir as SortByDirection },
    onSort, toggle, indicator, thStyle,
  };
}

/** Applies a column-aware, ascending-oriented `compare` plus a sort direction to `data`. */
export function applyColumnSort<T, C extends ColumnId>(
  data: T[], compare: ColumnCompare<T, C>, sortCol: C, sortDir: SortDir,
): T[] {
  const sign = sortDir === 'asc' ? 1 : -1;
  return [...data].sort((a, b) => compare(a, b, sortCol) * sign);
}

/**
 * Builds a key-column compare from each row's value for that column (the row's own property
 * by default): two strings compare with French `localeCompare`, anything else numerically.
 */
export function byValue<T, K extends keyof T & string>(
  getValue: (item: T, col: K) => string | number = (item, col) => item[col] as unknown as string | number,
): ColumnCompare<T, K> {
  return (a, b, col) => {
    const va = getValue(a, col);
    const vb = getValue(b, col);
    return typeof va === 'string' && typeof vb === 'string'
      ? compareText(va, vb)
      : (va as number) - (vb as number);
  };
}

/**
 * The common case: one table, one sort state. `compare` returns an ascending-oriented
 * comparison for the given column (an index for PatternFly `Th` headers, a key for custom
 * `<th>` headers, see byValue); this hook owns everything else.
 */
export function useColumnSort<T>(
  data: T[], compare: ColumnCompare<T, number>, defaultCol: number, defaultDir?: SortDir,
): ColumnSortResult<T, number>;
export function useColumnSort<T, K extends string>(
  data: T[], compare: ColumnCompare<T, K>, defaultCol: K, defaultDir?: SortDir,
): ColumnSortResult<T, K>;
export function useColumnSort<T, C extends ColumnId>(
  data: T[], compare: ColumnCompare<T, C>, defaultCol: C, defaultDir: SortDir = 'asc',
): ColumnSortResult<T, C> {
  const state = useSortCore(defaultCol, defaultDir);
  return { ...state, sorted: applyColumnSort(data, compare, state.sortCol, state.sortDir) };
}
