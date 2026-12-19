// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { DEFAULT_SERIES_COLOR, TOTAL_SERIES_COLOR } from '../theme/chartPalette';
import {
  DEF_COLOR, OFF_COLOR, crosshairPrimaryData, crosshairSeries, holdingValues, indexViewValues,
  isShown, pointerBaseData, shortTicker, toggleSolo, valueBounds, yDomainFor,
  type IndexChartData, type IndexPoint,
} from './indexChart.utils';

const pt = (iso: string, y: number): IndexPoint => ({ x: new Date(iso), y });

const data = (overrides: Partial<IndexChartData> = {}): IndexChartData => ({
  totalIndexData: [pt('2024-01-01', 100), pt('2024-02-01', 130)],
  offIndexData: [pt('2024-01-01', 90)],
  defIndexData: [pt('2024-01-01', 110)],
  poolSeriesData: { A: [pt('2024-01-01', 80)], B: [pt('2024-01-01', 120)], Z: [pt('2024-01-01', 999)] },
  holdingSeriesData: { X: [pt('2024-01-01', 70)], Y: [pt('2024-01-01', 140)] },
  holdingColorMap: { X: '#123456' },
  poolColorMap: { A: '#AA0000' },
  activePools: ['A', 'B'],
  activeHoldingTickers: ['X', 'Y'],
  visiblePools: null,
  visibleStrats: null,
  visibleHoldings: null,
  ...overrides,
});

const labels = { total: 'Total', strategy: (key: string) => `S:${key}` };
const first = (points: IndexPoint[]) => points[0] ?? null;

describe('isShown / toggleSolo', () => {
  it('treats null as everything shown', () => {
    expect(isShown(null, 'a')).toBe(true);
    expect(isShown(new Set(['b']), 'a')).toBe(false);
  });
  it('shows only the clicked series from "all shown", toggles it after, and resets once empty', () => {
    expect(toggleSolo(null, 'a')).toEqual(new Set(['a']));
    expect(toggleSolo(new Set(['a']), 'b')).toEqual(new Set(['a', 'b']));
    expect(toggleSolo(new Set(['a', 'b']), 'b')).toEqual(new Set(['a']));
    expect(toggleSolo(new Set(['a']), 'a')).toBeNull();
  });
});

describe('valueBounds / yDomainFor', () => {
  it('defaults to 0..150 without values', () => {
    expect(valueBounds([])).toEqual({ min: 0, max: 150 });
  });
  it('spans the values, reaching down to at least 95', () => {
    expect(valueBounds([120, 100, 200])).toEqual({ min: 100, max: 200 });
    expect(yDomainFor({ min: 200, max: 300 })).toEqual([95, 306]);
    expect(yDomainFor({ min: 50, max: 100 })).toEqual([48.5, 102]);
  });
});

describe('indexViewValues / holdingValues', () => {
  it('takes the values of the shown series of each view', () => {
    expect(indexViewValues('total', data())).toEqual([100, 130]);
    expect(indexViewValues('strategie', data())).toEqual([90, 110]);
    expect(indexViewValues('strategie', data({ visibleStrats: new Set(['Défensif']) }))).toEqual([110]);
    expect(indexViewValues('strategie', data({ visibleStrats: new Set(['Offensif']) }))).toEqual([90]);
    expect(indexViewValues('pools', data({ visiblePools: new Set(['B']) }))).toEqual([120]);
    expect(indexViewValues('positions', data())).toEqual([]);
  });
  it('takes the shown positions, missing series counting as empty', () => {
    expect(holdingValues(data({ visibleHoldings: new Set(['Y']) }))).toEqual([140]);
    expect(holdingValues(data({ activeHoldingTickers: ['Q'] }))).toEqual([]);
  });
});

describe('pointerBaseData', () => {
  it('prefers the total series, then the offensive one, then the defensive one', () => {
    const c = data();
    expect(pointerBaseData(c)).toBe(c.totalIndexData);
    const d = data({ totalIndexData: [] });
    expect(pointerBaseData(d)).toBe(d.offIndexData);
    const e = data({ totalIndexData: [], offIndexData: [] });
    expect(pointerBaseData(e)).toBe(e.defIndexData);
  });
});

describe('crosshairSeries / crosshairPrimaryData', () => {
  it('total view: one total row', () => {
    expect(crosshairSeries('total', data(), labels, first)).toEqual([{ name: 'Total', value: 100, color: TOTAL_SERIES_COLOR }]);
    expect(crosshairPrimaryData('total', data())).toHaveLength(2);
  });
  it('strategy view: the shown strategies with their label', () => {
    expect(crosshairSeries('strategie', data(), labels, first)).toEqual([
      { name: 'S:Offensif', value: 90, color: OFF_COLOR },
      { name: 'S:Défensif', value: 110, color: DEF_COLOR },
    ]);
    expect(crosshairSeries('strategie', data({ visibleStrats: new Set() }), labels, first)).toEqual([]);
    expect(crosshairPrimaryData('strategie', data())).toHaveLength(2);
  });
  it('pools view: the shown active pools in their mapped colour, skipping a pool without a point', () => {
    const d = data({ activePools: ['A', 'B', 'missing'], visiblePools: new Set(['A', 'B', 'missing']) });
    expect(crosshairSeries('pools', d, labels, first)).toEqual([
      { name: 'A', value: 80, color: '#AA0000' },
      { name: 'B', value: 120, color: DEFAULT_SERIES_COLOR },
    ]);
    expect(crosshairPrimaryData('pools', d)).toHaveLength(2);
  });
  it('positions view: the shown positions, falling back to the default colour', () => {
    expect(crosshairSeries('positions', data({ activeHoldingTickers: ['X', 'Y', 'Q'] }), labels, first)).toEqual([
      { name: 'X', value: 70, color: '#123456' },
      { name: 'Y', value: 140, color: DEFAULT_SERIES_COLOR },
    ]);
    expect(crosshairPrimaryData('positions', data({ activeHoldingTickers: ['X', 'Q'] }))).toHaveLength(1);
  });
});

describe('shortTicker', () => {
  it('cuts tickers longer than 12 characters', () => {
    expect(shortTicker('ABCDEFGHIJKL')).toBe('ABCDEFGHIJKL');
    expect(shortTicker('ABCDEFGHIJKLM')).toBe('ABCDEFGHIJKL…');
  });
});
