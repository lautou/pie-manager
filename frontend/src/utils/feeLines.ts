// SPDX-License-Identifier: AGPL-3.0-or-later
// Linked fee lines of a transaction (issue #173): each line is a fee product plus an amount
// in that product's own currency (EUR or the transaction's currency), entered exactly as the
// broker shows it. The backend derives the EUR equivalent with the transaction's own rate.
import type { Broker, Product, Transaction } from '../types';
import type { FeeLinePayload } from '../api/queries';

export interface FeeLine {
  ticker: string;
  amount: number;
}

export const COURTAGE_FEE_TICKER = 'FRAIS.COURTAGE.EUR';
export const TTF_FEE_TICKER = 'FRAIS.TTF.EUR';

// Sets the amount of the line for `ticker`, adding the line when it is missing. A zero
// amount never adds a line (an estimate of 0 must not clutter the form). Returns `lines`
// itself when nothing changes, so a functional setState can bail out of re-rendering.
export function setFeeAmount(lines: FeeLine[], ticker: string, amount: number): FeeLine[] {
  const idx = lines.findIndex((l) => l.ticker === ticker);
  if (idx === -1) return amount === 0 ? lines : [...lines, { ticker, amount }];
  if (lines[idx].amount === amount) return lines;
  return lines.map((l, i) => (i === idx ? { ...l, amount } : l));
}

// Existing linked fees as editable lines. `unit_price` holds the fee's native amount
// (quantity is always -1 on a linked fee), so re-saving sends back the exact stored values
// and the backend leaves those fees untouched.
export function feeLinesFromLinked(linkedFees: Transaction[]): FeeLine[] {
  return [...linkedFees]
    .sort((a, b) => a.id - b.id)
    .map((f) => ({ ticker: f.ticker, amount: f.unit_price }));
}

// The broker's default fee products, as empty lines to fill in.
export function defaultFeeLines(broker: Broker | null): FeeLine[] {
  return (broker?.default_fee_tickers ?? []).map((ticker) => ({ ticker, amount: 0 }));
}

// Lines worth sending: a product picked and a non-zero amount.
export function feeLinesPayload(lines: FeeLine[]): FeeLinePayload[] {
  return lines
    .filter((l) => l.ticker !== '' && l.amount > 0)
    .map((l) => ({ ticker: l.ticker, amount: l.amount }));
}

// EUR equivalent of one line, the way the backend computes it.
export function feeLineEur(line: FeeLine, products: Product[], exchangeRate: number): number {
  const currency = products.find((p) => p.ticker === line.ticker)?.currency ?? 'EUR';
  return currency === 'EUR' ? line.amount : line.amount * exchangeRate;
}

export function totalFeesEur(lines: FeeLine[], products: Product[], exchangeRate: number): number {
  return lines.reduce((sum, l) => sum + feeLineEur(l, products, exchangeRate), 0);
}

// Fee products a line may use on a transaction in `currency`: EUR ones and those in the
// transaction's own currency (the backend rejects any other currency).
export function eligibleFeeProducts(products: Product[], currency: string): Product[] {
  return products.filter(
    (p) => p.category === 'Frais' && (p.currency === 'EUR' || p.currency === currency),
  );
}
