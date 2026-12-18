// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeHolding } from '../../../tests/utils/factories';
import type { DailySnapshot } from '../../types';
import {
  buildIndexChartSeries, clampZoom, downsamplePatrimoine, groupHoldingsByPool, patrimoineAbsChange,
  patrimoinePct, periodStart, rebaseToZoom, scaleToDateRange, sumValueEur, twrrPct,
} from './performance.utils';

const snap = (date: string, total_eur: number): DailySnapshot =>
  ({ id: 0, portfolio_id: 1, date, total_eur, offensive_eur: 0, defensive_eur: 0 });

describe('periodStart', () => {
  const ref = new Date(2024, 5, 15);
  it.each([
    ['1M', new Date(2024, 4, 15)],
    ['3M', new Date(2024, 2, 15)],
    ['1Y', new Date(2023, 5, 15)],
    ['YTD', new Date(2024, 0, 1)],
    ['5Y', new Date(2019, 5, 15)],
    ['10Y', new Date(2014, 5, 15)],
  ] as const)('%s counts back from the reference date', (period, expected) => {
    expect(periodStart(period, ref)).toEqual(expected);
  });
  it('MAX has no start', () => {
    expect(periodStart('MAX', ref)).toBeNull();
  });
});

describe('twrrPct', () => {
  const total = [
    { date: '2023-01-01', index: 100 },
    { date: '2024-01-01', index: 110 },
    { date: '2024-06-01', index: 121 },
  ];
  it('is null with fewer than two points', () => {
    expect(twrrPct([total[0]], 'MAX')).toBeNull();
  });
  it('measures MAX from the first point', () => {
    expect(twrrPct(total, 'MAX')).toBeCloseTo(21);
  });
  it('measures a period from the first point on or after its start', () => {
    expect(twrrPct(total, '1Y')).toBeCloseTo(10);
  });
  it('is null when the history is shorter than the period', () => {
    expect(twrrPct(total, '5Y')).toBeNull();
  });
  it('is null when the only point in the period is the last one', () => {
    expect(twrrPct(total, '1M')).toBeNull();
  });
  it('is null when the start index is zero', () => {
    expect(twrrPct([{ date: '2023-01-01', index: 0 }, { date: '2024-01-01', index: 10 }], 'MAX')).toBeNull();
  });
});

describe('patrimoinePct / patrimoineAbsChange', () => {
  const sorted = [snap('2023-01-01', 1000), snap('2023-06-01', 1100), snap('2024-06-01', 1200)];
  it('compare the last value with the last snapshot on or before the period start', () => {
    expect(patrimoinePct(sorted, '1Y')).toBeCloseTo((1200 / 1100 - 1) * 100);
    expect(patrimoineAbsChange(sorted, '1Y')).toBe(100);
  });
  it('compare with the first snapshot for MAX', () => {
    expect(patrimoineAbsChange(sorted, 'MAX')).toBe(200);
  });
  it('are null with fewer than two snapshots, or no reference before the period', () => {
    expect(patrimoinePct([sorted[0]], 'MAX')).toBeNull();
    expect(patrimoineAbsChange(sorted, '5Y')).toBeNull();
  });
  it('are null when the reference value is zero', () => {
    expect(patrimoinePct([snap('2023-01-01', 0), snap('2024-06-01', 5)], '1Y')).toBeNull();
  });
  it('keep the MAX change in EUR but give no % from a portfolio that began empty', () => {
    const fromEmpty = [snap('2023-01-01', 0), snap('2024-06-01', 5)];
    expect(patrimoinePct(fromEmpty, 'MAX')).toBeNull();
    expect(patrimoineAbsChange(fromEmpty, 'MAX')).toBe(5);
  });
});

describe('scaleToDateRange', () => {
  afterEach(() => { vi.useRealTimers(); });
  it.each([
    ['1M', new Date(2024, 4, 15)],
    ['3M', new Date(2024, 2, 15)],
    ['1Y', new Date(2023, 5, 15)],
    ['YTD', new Date(2024, 0, 1)],
    ['5Y', new Date(2019, 5, 15)],
    ['10Y', new Date(2014, 5, 15)],
    ['unknown', new Date(2023, 5, 15)],
  ])('%s ends today at midnight', (scale, start) => {
    vi.useFakeTimers({ now: new Date(2024, 5, 15, 14, 30) });
    expect(scaleToDateRange(scale)).toEqual({ x: [start, new Date(2024, 5, 15)] });
  });
  it('MAX has no range', () => {
    expect(scaleToDateRange('MAX')).toBeUndefined();
  });
});

describe('clampZoom', () => {
  it('leaves a domain without x alone', () => {
    const domain = { y: [0, 1] as [number, number] };
    expect(clampZoom(domain, 1000)).toBe(domain);
  });
  it('widens an x range narrower than the minimum', () => {
    const d = new Date(2024, 0, 1);
    const { x } = clampZoom({ x: [d, d] }, 86_400_000);
    expect(x![1].getTime() - x![0].getTime()).toBe(86_400_000);
  });
});

describe('rebaseToZoom', () => {
  const raw = [{ x: new Date(2024, 0, 1), y: 50 }, { x: new Date(2024, 1, 1), y: 100 }];
  it('returns an empty series unchanged', () => {
    expect(rebaseToZoom([], undefined)).toEqual([]);
  });
  it('rebases to the first point without a zoom start', () => {
    expect(rebaseToZoom(raw, undefined).map((p) => p.y)).toEqual([100, 200]);
  });
  it('rebases to the first point inside the zoom window, or the first point when none is', () => {
    expect(rebaseToZoom(raw, new Date(2024, 0, 15)).map((p) => p.y)).toEqual([50, 100]);
    expect(rebaseToZoom(raw, new Date(2025, 0, 1)).map((p) => p.y)).toEqual([100, 200]);
  });
  it('leaves the series alone when the reference value is zero', () => {
    const zero = [{ x: new Date(2024, 0, 1), y: 0 }, { x: new Date(2024, 1, 1), y: 3 }];
    expect(rebaseToZoom(zero, undefined)).toBe(zero);
  });
});

describe('buildIndexChartSeries', () => {
  it('returns empty series without TWRR data', () => {
    const s = buildIndexChartSeries(undefined, undefined);
    expect(s.totalIndexData).toEqual([]);
    expect(s.activePools).toEqual([]);
    expect(s.activePositionTickers).toEqual([]);
  });
  it('rebases every series, tags pools and positions, and keeps the ones with data in the zoom', () => {
    const twrr = {
      total: [{ date: '2024-01-01', index: 2 }],
      offensive: [], defensive: [],
      pools: { A: [{ date: '2024-01-01', index: 4 }], B: [], C: [{ date: '2020-01-01', index: 1 }] },
      positions: { X: [{ date: '2024-01-01', index: 5 }], Y: [] },
    };
    const zoom = { x: [new Date('2023-12-01'), new Date('2024-02-01')] as [Date, Date] };
    const s = buildIndexChartSeries(twrr, zoom);
    expect(s.totalIndexData[0].y).toBe(100);
    expect(s.poolSeriesData.A[0]).toMatchObject({ y: 100, name: 'A' });
    expect(s.activePools).toEqual(['A']);
    expect(s.positionSeriesData.X[0]).toMatchObject({ y: 100, ticker: 'X' });
    expect(s.activePositionTickers).toEqual(['X']);
    expect(Object.keys(s.positionColorMap)).toEqual(['X', 'Y']);
    expect(buildIndexChartSeries(twrr, undefined).activePools).toEqual(['A', 'C']);
  });
});

describe('downsamplePatrimoine', () => {
  it('keeps every snapshot of a short history', () => {
    expect(downsamplePatrimoine([snap('2024-01-01', 1.4), snap('2024-01-02', 2.6)]))
      .toEqual([{ x: new Date('2024-01-01'), y: 1 }, { x: new Date('2024-01-02'), y: 3 }]);
  });
  it('keeps one snapshot per step, and always the last', () => {
    const many = Array.from({ length: 301 }, (_, i) => snap(`2024-01-01`, i));
    const out = downsamplePatrimoine(many);
    expect(out.map((p) => p.y)).toEqual([...Array.from({ length: 151 }, (_, i) => i * 2)]);
  });
});

describe('groupHoldingsByPool', () => {
  it('sorts pools by value descending, unassigned last', () => {
    const holdings = [
      makeHolding({ ticker: 'U', pool_name: null, value_eur: 999 }),
      makeHolding({ ticker: 'S', pool_name: 'Small', value_eur: 10 }),
      makeHolding({ ticker: 'B1', pool_name: 'Big', value_eur: 50 }),
      makeHolding({ ticker: 'B2', pool_name: 'Big', value_eur: 50 }),
    ];
    const groups = groupHoldingsByPool(holdings, 'None');
    expect(groups.map(([name]) => name)).toEqual(['Big', 'Small', 'None']);
    expect(sumValueEur(groups[0][1])).toBe(100);
  });
});
