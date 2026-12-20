// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SortByDirection } from '@patternfly/react-table';
import { ui } from '../theme/uiColors';
import { useColumnSort, useSortState, applyColumnSort, byValue } from './useColumnSort';

interface Row { name: string; value: number }

const DATA: Row[] = [
  { name: 'Zebra', value: 10 },
  { name: 'Apple', value: 30 },
  { name: 'Mango', value: 20 },
];

const compare = (a: Row, b: Row, index: number): number => {
  switch (index) {
    case 0: return a.name.localeCompare(b.name);
    case 1: return a.value - b.value;
    default: return 0;
  }
};

describe('useColumnSort', () => {
  it('sorts by defaultIndex ascending initially', () => {
    const { result } = renderHook(() => useColumnSort(DATA, compare, 0));
    expect(result.current.sorted.map((r) => r.name)).toEqual(['Apple', 'Mango', 'Zebra']);
    expect(result.current.sortBy).toEqual({ index: 0, direction: 'asc' });
  });

  it('honors an explicit defaultDir', () => {
    const { result } = renderHook(() => useColumnSort(DATA, compare, 0, 'desc'));
    expect(result.current.sorted.map((r) => r.name)).toEqual(['Zebra', 'Mango', 'Apple']);
    expect(result.current.sortBy).toEqual({ index: 0, direction: 'desc' });
  });

  it('onSort switches column and direction', () => {
    const { result } = renderHook(() => useColumnSort(DATA, compare, 0));

    act(() => {
      result.current.onSort({} as React.MouseEvent, 1, 'desc' as SortByDirection);
    });

    expect(result.current.sortBy).toEqual({ index: 1, direction: 'desc' });
    expect(result.current.sorted.map((r) => r.value)).toEqual([30, 20, 10]);
  });
});

describe('useSortState + applyColumnSort', () => {
  it('one shared sort state can drive several independently-sorted arrays', () => {
    const other: Row[] = [{ name: 'Banana', value: 5 }, { name: 'Cherry', value: 1 }];
    const { result } = renderHook(() => useSortState(1));

    expect(applyColumnSort(DATA, compare, result.current.sortCol, result.current.sortDir)
      .map((r) => r.value)).toEqual([10, 20, 30]);
    expect(applyColumnSort(other, compare, result.current.sortCol, result.current.sortDir)
      .map((r) => r.value)).toEqual([1, 5]);

    act(() => {
      result.current.onSort({} as React.MouseEvent, 1, 'desc' as SortByDirection);
    });

    expect(applyColumnSort(other, compare, result.current.sortCol, result.current.sortDir)
      .map((r) => r.value)).toEqual([5, 1]);
  });
});

describe('useColumnSort by key (custom <th> headers)', () => {
  type Col = keyof Row & string;
  const byKey = byValue<Row, Col>();

  it('sorts by defaultCol ascending initially', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name'));
    expect(result.current.sorted[0].name).toBe('Apple');
    expect(result.current.sorted[2].name).toBe('Zebra');
  });

  it('toggle: clicking the same column again switches direction from asc to desc', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name'));

    expect(result.current.sortDir).toBe('asc');
    expect(result.current.sorted[0].name).toBe('Apple');

    act(() => { result.current.toggle('name'); });

    expect(result.current.sortDir).toBe('desc');
    expect(result.current.sorted[0].name).toBe('Zebra');
  });

  it('toggle: clicking a different column switches to it, sorted ascending', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name'));

    expect(result.current.sortCol).toBe('name');

    act(() => { result.current.toggle('value'); });

    expect(result.current.sortCol).toBe('value');
    expect(result.current.sortDir).toBe('asc');
    // Sorted by value ascending: 10, 20, 30
    expect(result.current.sorted[0].name).toBe('Zebra');
    expect(result.current.sorted[2].name).toBe('Apple');
  });

  it('toggle same column twice returns to asc', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name'));

    act(() => { result.current.toggle('name'); }); // → desc
    act(() => { result.current.toggle('name'); }); // → asc again

    expect(result.current.sortDir).toBe('asc');
    expect(result.current.sorted[0].name).toBe('Apple');
  });

  it('indicator returns ▲ for current col asc, ▼ for desc, ⇅ for other', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name'));

    expect(result.current.indicator('name')).toBe(' ▲');

    act(() => { result.current.toggle('name'); }); // → desc
    expect(result.current.indicator('name')).toBe(' ▼');
    expect(result.current.indicator('value')).toBe(' ⇅');
  });

  it('thStyle returns blue for current col, grey for other', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name'));

    expect(result.current.thStyle('name').color).toBe(ui.text.link);
    expect(result.current.thStyle('value').color).toBe(ui.text.subtle);
  });

  it('uses the getValue function given to byValue', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(
      DATA, byValue<Row, Col>((item, col) => item[col] as number), 'value',
    ));

    // Should sort numerically by value ascending: 10, 20, 30
    expect(result.current.sorted[0].value).toBe(10);
    expect(result.current.sorted[2].value).toBe(30);
  });

  it('defaultDir desc sorts descending initially', () => {
    const { result } = renderHook(() => useColumnSort<Row, Col>(DATA, byKey, 'name', 'desc'));

    expect(result.current.sorted[0].name).toBe('Zebra');
    expect(result.current.sorted[2].name).toBe('Apple');
  });
});
