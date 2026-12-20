// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AccountPosition, AccountSummary, TickerCapitalGains } from '../../types';
import { compareText } from '../../utils/compare';
import { gainPct } from '../../utils/pv';
import { ACCOUNT_COLORS, DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';

// Fallback colors by account name (used when account.color is not set in DB)
export const getAccountColor = (account: { name: string; color?: string | null }): string =>
  account.color ?? ACCOUNT_COLORS[account.name] ?? DEFAULT_SERIES_COLOR;

// Column indices for summary table
export const SUMM_COL = { name: 0, cash: 1, positions: 2, total: 3, pct: 4 } as const;
type SummColIndex = typeof SUMM_COL[keyof typeof SUMM_COL];

// Column indices for per-account detail table
export const ACC_COL = { ticker: 0, name: 1, qty: 2, price: 3, native: 4, totalEur: 5, pvEur: 6, pvPct: 7, source: 8 } as const;
type AccColIndex = typeof ACC_COL[keyof typeof ACC_COL];

export function computePV(pos: AccountPosition, cump: number | undefined): { pvEur: number; pvPct: number } | null {
  if (!cump || cump === 0 || pos.category === 'Frais') return null;
  const costBasis = Math.abs(pos.quantity) * cump;
  const pvEur = pos.value_eur - costBasis;
  const pvPct = gainPct(pvEur, costBasis);
  return pvPct === null ? null : { pvEur, pvPct };
}

/** Each ticker's CUMP, from one account's capital gains. */
export function buildCumpMap(tickers: TickerCapitalGains[]): Record<string, number> {
  const cumpMap: Record<string, number> = {};
  for (const t of tickers) {
    cumpMap[t.ticker] = t.cump;
  }
  return cumpMap;
}

/** An account's total unrealized gain, and whether any of its positions has one. */
export function accountPvTotal(positions: AccountPosition[], cumpMap: Record<string, number>) {
  const accountPV = positions.reduce((sum, pos) => {
    const pv = computePV(pos, cumpMap[pos.ticker]);
    return sum + (pv?.pvEur ?? 0);
  }, 0);
  const hasPV = positions.some((pos) => computePV(pos, cumpMap[pos.ticker]) !== null);
  return { accountPV, hasPV };
}

/** Cash, securities and overall totals across every account. */
export function accountsTotals(summaries: AccountSummary[]) {
  return {
    grandTotalCash: summaries.reduce((s, a) => s + a.cash_balance_eur, 0),
    grandTotalPositions: summaries.reduce((s, a) => s + a.positions_value_eur, 0),
    grandTotal: summaries.reduce((s, a) => s + a.total_eur, 0),
  };
}

/** Ascending comparison of two accounts for a column of the summary table. */
export function makeSummaryCompare(grandTotal: number) {
  return (a: AccountSummary, b: AccountSummary, index: number): number => {
    switch (index as SummColIndex) {
      case SUMM_COL.name:      return compareText(a.name, b.name);
      case SUMM_COL.cash:      return a.cash_balance_eur - b.cash_balance_eur;
      case SUMM_COL.positions: return a.positions_value_eur - b.positions_value_eur;
      case SUMM_COL.total:     return a.total_eur - b.total_eur;
      case SUMM_COL.pct: {
        const pA = grandTotal > 0 ? a.total_eur / grandTotal : 0;
        const pB = grandTotal > 0 ? b.total_eur / grandTotal : 0;
        return pA - pB;
      }
      default: return 0; // TypeScript exhaustive switch — unreachable
    }
  };
}

/** Ascending comparison of two positions for a column of an account's detail table. */
export function makePositionCompare(cumpMap: Record<string, number>) {
  return (a: AccountPosition, b: AccountPosition, index: number): number => {
    const pvA = computePV(a, cumpMap[a.ticker])?.pvEur ?? -Infinity;
    const pvB = computePV(b, cumpMap[b.ticker])?.pvEur ?? -Infinity;
    const pctA = computePV(a, cumpMap[a.ticker])?.pvPct ?? -Infinity;
    const pctB = computePV(b, cumpMap[b.ticker])?.pvPct ?? -Infinity;
    switch (index as AccColIndex) {
      case ACC_COL.ticker:   return compareText(a.ticker, b.ticker);
      case ACC_COL.name:     return compareText(a.product_name, b.product_name);
      case ACC_COL.totalEur: return a.value_eur - b.value_eur;
      case ACC_COL.pvEur:    return pvA - pvB;
      case ACC_COL.pvPct:    return pctA - pctB;
      default: return 0;
    }
  };
}
