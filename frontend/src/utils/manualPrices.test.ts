// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi } from 'vitest';
import type { Holding, Product } from '../types';

vi.mock('./format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./format')>()),
  localDateStr: () => '2026-03-31',
}));

import { daysSince, heldManualProducts, isPriceStale } from './manualPrices';

describe('daysSince / isPriceStale', () => {
  it('counts calendar days from today', () => {
    expect(daysSince('2026-03-01')).toBe(30);
    expect(daysSince('2026-03-31')).toBe(0);
  });

  it('flags an empty history as stale', () => {
    expect(isPriceStale([])).toBe(true);
  });

  it('flags a latest price older than 30 days, not one exactly 30 days old', () => {
    expect(isPriceStale([{ date: '2026-02-28' }])).toBe(true);
    expect(isPriceStale([{ date: '2026-03-01' }])).toBe(false);
  });
});

describe('heldManualProducts', () => {
  const product = (ticker: string, instrument_type: string) => ({ ticker, instrument_type }) as Product;
  const holding = (ticker: string) => ({ ticker }) as Holding;

  it('keeps the physical gold products the portfolio holds', () => {
    const products = [product('GOLD.A', 'Or physique'), product('GOLD.B', 'Or physique'), product('ETF.A', 'ETF')];
    expect(heldManualProducts(products, [holding('GOLD.A'), holding('ETF.A')]).map((p) => p.ticker))
      .toEqual(['GOLD.A']);
  });

  it('is empty while products or holdings are loading', () => {
    expect(heldManualProducts(undefined, [holding('GOLD.A')])).toEqual([]);
    expect(heldManualProducts([product('GOLD.A', 'Or physique')], undefined)).toEqual([]);
  });
});
