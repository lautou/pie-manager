// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ExecutionRow } from '../hooks/useTransactionForm';

/** The rate an extra execution is saved with: its own, or the order's when left empty (0). */
export function executionRate(exec: Pick<ExecutionRow, 'exchange_rate'>, orderRate: number): number {
  return exec.exchange_rate || orderRate;
}

/** One execution's amount in EUR. */
export function executionEur(quantity: number, unitPrice: number, rate: number): number {
  return Math.abs(quantity * unitPrice * rate);
}

/** EUR amount and share count of a fractional order: its first execution plus the extra ones. */
export function fractionalOrderTotals(
  first: { quantity: number; unit_price: number; exchange_rate: number },
  extra: ExecutionRow[],
): { eur: number; quantity: number } {
  return extra.reduce(
    (acc, e) => ({
      eur: acc.eur + executionEur(e.quantity, e.unit_price, executionRate(e, first.exchange_rate)),
      quantity: acc.quantity + Math.abs(e.quantity),
    }),
    { eur: executionEur(first.quantity, first.unit_price, first.exchange_rate), quantity: Math.abs(first.quantity) },
  );
}
