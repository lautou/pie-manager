// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { makeAccountPosition, makeAccountSummary, makeTickerCapitalGains } from '../../../tests/utils/factories';
import { DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';
import {
  ACC_COL, SUMM_COL, accountPvTotal, accountsTotals, buildCumpMap, computePV, getAccountColor,
  makePositionCompare, makeSummaryCompare,
} from './accounts.utils';

describe('getAccountColor', () => {
  it('prefers the stored colour, then the default', () => {
    expect(getAccountColor({ name: 'Any', color: '#123456' })).toBe('#123456');
    expect(getAccountColor({ name: 'No such broker', color: null })).toBe(DEFAULT_SERIES_COLOR);
  });
});

describe('computePV', () => {
  const pos = makeAccountPosition({ quantity: -10, value_eur: 120, category: 'Actif' });

  it('values the gain against quantity × CUMP', () => {
    expect(computePV(pos, 10)).toEqual({ pvEur: 20, pvPct: 20 });
  });

  it('has no gain without a CUMP, for a fee or without quantity', () => {
    expect(computePV(pos, undefined)).toBeNull();
    expect(computePV(pos, 0)).toBeNull();
    expect(computePV({ ...pos, category: 'Frais' }, 10)).toBeNull();
    expect(computePV({ ...pos, quantity: 0 }, 10)).toBeNull();
  });
});

describe('buildCumpMap / accountPvTotal', () => {
  it('maps tickers to their CUMP and sums the gains', () => {
    const cumpMap = buildCumpMap([makeTickerCapitalGains({ ticker: 'AAA', cump: 10 })]);
    expect(cumpMap).toEqual({ AAA: 10 });
    const positions = [
      makeAccountPosition({ ticker: 'AAA', quantity: 10, value_eur: 120, category: 'Actif' }),
      makeAccountPosition({ ticker: 'BBB', quantity: 10, value_eur: 50, category: 'Actif' }),
    ];
    expect(accountPvTotal(positions, cumpMap)).toEqual({ accountPV: 20, hasPV: true });
    expect(accountPvTotal(positions, {})).toEqual({ accountPV: 0, hasPV: false });
  });
});

describe('accountsTotals', () => {
  it('sums cash, securities and totals', () => {
    const summaries = [
      makeAccountSummary({ cash_balance_eur: 10, positions_value_eur: 90, total_eur: 100 }),
      makeAccountSummary({ cash_balance_eur: 5, positions_value_eur: 45, total_eur: 50 }),
    ];
    expect(accountsTotals(summaries)).toEqual({ grandTotalCash: 15, grandTotalPositions: 135, grandTotal: 150 });
  });
});

describe('makeSummaryCompare', () => {
  const a = makeAccountSummary({ name: 'A', cash_balance_eur: 10, positions_value_eur: 90, total_eur: 100 });
  const b = makeAccountSummary({ name: 'B', cash_balance_eur: 5, positions_value_eur: 45, total_eur: 50 });

  it('compares every summary column', () => {
    const compare = makeSummaryCompare(150);
    expect(compare(a, b, SUMM_COL.name)).toBeLessThan(0);
    expect(compare(a, b, SUMM_COL.cash)).toBe(5);
    expect(compare(a, b, SUMM_COL.positions)).toBe(45);
    expect(compare(a, b, SUMM_COL.total)).toBe(50);
    expect(compare(a, b, SUMM_COL.pct)).toBeCloseTo(1 / 3);
    expect(compare(a, b, 99)).toBe(0);
  });

  it('gives every account a zero share of an empty total', () => {
    expect(makeSummaryCompare(0)(a, b, SUMM_COL.pct)).toBe(0);
  });
});

describe('makePositionCompare', () => {
  const a = makeAccountPosition({ ticker: 'AAA', product_name: 'Alpha', quantity: 10, value_eur: 120, category: 'Actif' });
  const b = makeAccountPosition({ ticker: 'BBB', product_name: 'Beta', quantity: 10, value_eur: 50, category: 'Actif' });
  const compare = makePositionCompare({ AAA: 10 });

  it('compares text and value columns', () => {
    expect(compare(a, b, ACC_COL.ticker)).toBeLessThan(0);
    expect(compare(a, b, ACC_COL.name)).toBeLessThan(0);
    expect(compare(a, b, ACC_COL.totalEur)).toBe(70);
    expect(compare(a, b, ACC_COL.source)).toBe(0);
  });

  it('sorts a position without a gain below every other', () => {
    expect(compare(a, b, ACC_COL.pvEur)).toBe(Infinity);
    expect(compare(b, a, ACC_COL.pvPct)).toBe(-Infinity);
  });
});
