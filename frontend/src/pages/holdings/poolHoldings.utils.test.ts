// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { makeHolding, makeTickerCapitalGains } from '../../../tests/utils/factories';
import type { TickerCapitalGains } from '../../types';
import { POS_COL, holdingRowFigures, makeHoldingsCompare, poolPvSubtotals, sumValueEur } from './poolHoldings.utils';

const a = makeHolding({ ticker: 'AAA', product_name: 'Alpha', value_eur: 100 });
const b = makeHolding({ ticker: 'BBB', product_name: 'Beta', value_eur: 300 });
const pvMap = new Map<string, TickerCapitalGains>([
  ['AAA', makeTickerCapitalGains({ ticker: 'AAA', unrealized_pv: 20, cost_basis_eur: 80 })],
  ['BBB', makeTickerCapitalGains({ ticker: 'BBB', unrealized_pv: 10, cost_basis_eur: 0 })],
]);

describe('sumValueEur', () => {
  it('sums the EUR values', () => {
    expect(sumValueEur([a, b])).toBe(400);
    expect(sumValueEur([])).toBe(0);
  });
});

describe('makeHoldingsCompare', () => {
  const compare = makeHoldingsCompare(400, pvMap);

  it('compares text, value and pool share columns', () => {
    expect(compare(a, b, POS_COL.ticker)).toBeLessThan(0);
    expect(compare(b, a, POS_COL.name)).toBeGreaterThan(0);
    expect(compare(a, b, POS_COL.totalEur)).toBe(-200);
    expect(compare(a, b, POS_COL.pctPool)).toBeCloseTo(-0.5);
  });

  it('gives every holding a zero share of an empty pool', () => {
    expect(makeHoldingsCompare(0, pvMap)(a, b, POS_COL.pctPool)).toBe(0);
  });

  it('compares unrealized gains, a missing one counting as 0', () => {
    const c = makeHolding({ ticker: 'CCC' });
    expect(compare(a, b, POS_COL.pvLatente)).toBe(10);
    expect(compare(c, a, POS_COL.pvLatente)).toBe(-20);
  });

  it('compares unrealized gain percentages, 0 without cost basis or data', () => {
    const c = makeHolding({ ticker: 'CCC' });
    expect(compare(a, b, POS_COL.pvLatentePct)).toBeCloseTo(25);
    expect(compare(c, b, POS_COL.pvLatentePct)).toBe(0);
  });

  it('leaves unsortable columns in place', () => {
    expect(compare(a, b, POS_COL.source)).toBe(0);
  });
});

describe('poolPvSubtotals', () => {
  it('sums the gains and cost bases of the holdings with data', () => {
    const c = makeHolding({ ticker: 'CCC' });
    expect(poolPvSubtotals([a, b, c], pvMap)).toEqual({ pvTotal: 30, costTotal: 80, hasPvData: true });
  });

  it('reports no data when no holding has any', () => {
    expect(poolPvSubtotals([makeHolding({ ticker: 'CCC' })], pvMap)).toEqual({ pvTotal: 0, costTotal: 0, hasPvData: false });
  });
});

describe('holdingRowFigures', () => {
  it('derives the pool share, native value and gain ratio', () => {
    // 5 units at 4 USD: 20 USD natively, whatever the EUR value is
    const h = makeHolding({ value_eur: 100, quantity: 5, currency: 'USD', last_price: 4 });
    expect(holdingRowFigures(h, 400, pvMap.get('AAA'))).toEqual({
      pctOfPool: 25, currency: 'USD', valueNative: 20, unrealizedPv: 20, pvPct: 25,
    });
  });

  it('falls back to EUR, no native value and no gain without data', () => {
    const h = makeHolding({ value_eur: 100, currency: '', last_price: 4 });
    expect(holdingRowFigures(h, 0, undefined)).toEqual({
      pctOfPool: 0, currency: 'EUR', valueNative: null, unrealizedPv: undefined, pvPct: undefined,
    });
  });

  it('has no native value without a price, and no ratio without cost basis', () => {
    const h = makeHolding({ value_eur: 100, currency: 'USD', last_price: 0 });
    const figures = holdingRowFigures(h, 400, pvMap.get('BBB'));
    expect(figures.valueNative).toBeNull();
    expect(figures.unrealizedPv).toBe(10);
    expect(figures.pvPct).toBeUndefined();
  });
});
