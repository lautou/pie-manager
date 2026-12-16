// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { executionEur, executionRate, fractionalOrderTotals } from './fractionalExecutions';

const exec = (quantity: number, unit_price: number, exchange_rate: number) =>
  ({ date: '2026-01-02', quantity, unit_price, exchange_rate });

describe('executionRate', () => {
  it("uses the execution's own rate, or the order's when left empty", () => {
    expect(executionRate({ exchange_rate: 0.85 }, 0.9)).toBe(0.85);
    expect(executionRate({ exchange_rate: 0 }, 0.9)).toBe(0.9);
  });
});

describe('executionEur', () => {
  it('converts at the rate whatever the sign of the quantity', () => {
    expect(executionEur(-10, 100, 0.9)).toBe(900);
    expect(executionEur(10, 100, 0.9)).toBe(900);
  });
});

describe('fractionalOrderTotals', () => {
  it('sums every execution in EUR, at each execution rate', () => {
    // USD order at 0.9: 10 × 100 = 900 €, then 5 × 100 at 0.8 = 400 €, then 2 × 100 at the order rate = 180 €
    const totals = fractionalOrderTotals(
      { quantity: -10, unit_price: 100, exchange_rate: 0.9 },
      [exec(-5, 100, 0.8), exec(-2, 100, 0)],
    );
    expect(totals.eur).toBeCloseTo(1480, 10);
    expect(totals.quantity).toBe(17);
  });

  it('is the first execution alone without extra ones', () => {
    expect(fractionalOrderTotals({ quantity: 3, unit_price: 10, exchange_rate: 1 }, []))
      .toEqual({ eur: 30, quantity: 3 });
  });
});
