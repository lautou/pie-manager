// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { makeCapitalGains, makeTickerCapitalGains } from '../../../tests/utils/factories';
import type { CapitalGainsEvent } from '../../types';
import { compareEvents, compareTickers, summarizeCapitalGains, summaryColKey } from './capitalGains.utils';

const event = (overrides: Partial<CapitalGainsEvent>): CapitalGainsEvent => ({
  date: '2025-01-01', ticker: 'AAA', product_name: 'Alpha', qty_sold: 1, cump_at_sell: 10,
  sell_price_eur: 12, realized_pv: 2, account_id: 1, ...overrides,
});

describe('summaryColKey', () => {
  it('sorts the name column like the ticker', () => {
    expect(summaryColKey(0)).toBe('ticker');
    expect(summaryColKey(1)).toBe('ticker');
    expect(summaryColKey(8)).toBe('net_pv');
  });
});

describe('compareTickers', () => {
  const a = makeTickerCapitalGains({ ticker: 'AAA', cump: 1, current_value_eur: 10, cost_basis_eur: 8, unrealized_pv: 2, realized_pv_total: 1 });
  const b = makeTickerCapitalGains({ ticker: 'BBB', cump: 2, current_value_eur: 5, cost_basis_eur: 0, unrealized_pv: 1, realized_pv_total: 5 });

  it('compares every summary column', () => {
    expect(compareTickers(a, b, 'ticker')).toBeLessThan(0);
    expect(compareTickers(a, b, 'cump')).toBe(-1);
    expect(compareTickers(a, b, 'current_value_eur')).toBe(5);
    expect(compareTickers(a, b, 'cost_basis_eur')).toBe(8);
    expect(compareTickers(a, b, 'unrealized_pv')).toBe(1);
    expect(compareTickers(a, b, 'unrealized_pv_pct')).toBe(0.25);
    expect(compareTickers(a, b, 'realized_pv_total')).toBe(-4);
    expect(compareTickers(a, b, 'net_pv')).toBe(-3);
  });
});

describe('compareEvents', () => {
  const a = event({ date: '2025-01-01', ticker: 'AAA', qty_sold: 1, cump_at_sell: 10, sell_price_eur: 12, realized_pv: 2 });
  const b = event({ date: '2025-02-01', ticker: 'BBB', qty_sold: 3, cump_at_sell: 5, sell_price_eur: 20, realized_pv: -1 });

  it('compares every history column', () => {
    expect(compareEvents(a, b, 'date')).toBeLessThan(0);
    expect(compareEvents(a, b, 'ticker')).toBeLessThan(0);
    expect(compareEvents(a, b, 'qty_sold')).toBe(-2);
    expect(compareEvents(a, b, 'cump_at_sell')).toBe(5);
    expect(compareEvents(a, b, 'sell_price_eur')).toBe(-8);
    expect(compareEvents(a, b, 'realized_pv')).toBe(3);
  });
});

describe('summarizeCapitalGains', () => {
  it('keeps held or realized tickers, flattens events and finds the earliest date', () => {
    const held = makeTickerCapitalGains({ ticker: 'H', qty_held: 1, realized_pv_total: 0, cost_basis_eur: 50, events: [event({ date: '2025-03-01' })] });
    const sold = makeTickerCapitalGains({ ticker: 'S', qty_held: 0, realized_pv_total: 5, cost_basis_eur: 0, events: [event({ date: '2024-06-01' })] });
    const idle = makeTickerCapitalGains({ ticker: 'I', qty_held: 0, realized_pv_total: 0, cost_basis_eur: 99, events: [] });
    const summary = summarizeCapitalGains(makeCapitalGains({ tickers: [held, sold, idle] }));
    expect(summary.visibleTickers.map(t => t.ticker)).toEqual(['H', 'S']);
    expect(summary.allEvents).toHaveLength(2);
    expect(summary.earliestEventDate).toBe('2024-06-01');
    expect(summary.totalCost).toBe(50);
  });

  it('has no earliest date without events', () => {
    expect(summarizeCapitalGains(makeCapitalGains({ tickers: [] })).earliestEventDate).toBeNull();
  });
});
