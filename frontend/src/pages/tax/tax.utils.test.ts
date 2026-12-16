// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  activeCarryForwardTotal,
  buildAvailableYears,
  currentYear,
  EXPIRY_LIMIT,
  isCurrent,
  isExpired,
  isExpiring,
  summarizeDisposals,
} from './tax.utils';
import type { FiscalCarryForward } from '../../types';
import type { FiscalPvDetail } from '../../api/queries';

const entry = (id: number, tax_year: number, amount_eur: number): FiscalCarryForward => ({
  id, portfolio_id: 1, tax_year, amount_eur,
});

const disposal = (ticker: string, realized_pv: number): FiscalPvDetail => ({
  date: '2026-03-01', ticker, product_name: ticker, qty_sold: 1, realized_pv,
  account_id: 1, sell_price: 10, sell_currency: 'EUR', sell_price_eur: 10,
});

describe('tax.utils', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the current year at call time', () => {
    expect(currentYear()).toBe(2026);
    vi.setSystemTime(new Date('2027-01-02T12:00:00'));
    expect(currentYear()).toBe(2027);
  });

  it('classifies years against the expiry limit', () => {
    const limitYear = 2026 - EXPIRY_LIMIT;
    expect(isExpired(limitYear - 1)).toBe(true);
    expect(isExpired(limitYear)).toBe(false);
    expect(isExpiring(limitYear)).toBe(true);
    expect(isExpiring(limitYear + 1)).toBe(false);
    expect(isCurrent(2026)).toBe(true);
    expect(isCurrent(2025)).toBe(false);
  });

  describe('buildAvailableYears', () => {
    it('offers every year from the current one down to 2010 when nothing is recorded', () => {
      const years = buildAvailableYears([]);
      expect(years[0]).toBe(2026);
      expect(years[years.length - 1]).toBe(2010);
      expect(years).toHaveLength(17);
    });

    it('skips recorded years', () => {
      const years = buildAvailableYears([entry(1, 2024, -100), entry(2, 2020, -50)]);
      expect(years).not.toContain(2024);
      expect(years).not.toContain(2020);
      expect(years).toContain(2025);
      expect(years[years.length - 1]).toBe(2010);
    });

    it('extends below 2010 down to the oldest recorded year', () => {
      const years = buildAvailableYears([entry(1, 2007, -100)]);
      expect(years).toContain(2008);
      expect(years).not.toContain(2007);
      expect(years[years.length - 1]).toBe(2008);
    });
  });

  it('totals only the non-expired carry-forwards', () => {
    expect(activeCarryForwardTotal([])).toBe(0);
    expect(activeCarryForwardTotal([
      entry(1, 2010, -999), // expired in 2026
      entry(2, 2016, -100), // expiring, still active
      entry(3, 2024, -50),
    ])).toBe(-150);
  });

  it('splits disposals into gains (net-zero included) and losses with gross totals', () => {
    const summary = summarizeDisposals([
      disposal('A', 300),
      disposal('B', -120),
      disposal('C', 0),
      disposal('D', -30),
    ]);
    expect(summary.gains.map((d) => d.ticker)).toEqual(['A', 'C']);
    expect(summary.losses.map((d) => d.ticker)).toEqual(['B', 'D']);
    expect(summary.grossGains).toBe(300);
    expect(summary.grossLosses).toBe(-150);
  });

  it('returns empty lists and zero totals without disposals', () => {
    expect(summarizeDisposals([])).toEqual({ grossGains: 0, grossLosses: 0, gains: [], losses: [] });
  });
});
