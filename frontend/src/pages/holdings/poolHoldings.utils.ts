// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure figures for one pool's holdings table. Kept apart from holdings.utils.ts, which the
// HoldingsPage tests replace with a mock exposing only groupAndSort/UNASSIGNED_POOL_KEY.
import type { Holding, TickerCapitalGains } from '../../types';
import { compareText } from '../../utils/compare';
import { nativePositionValue } from '../../utils/positionValue';

// Column indices for holdings table sort
export const POS_COL = { ticker: 0, name: 1, qty: 2, price: 3, totalEur: 4, totalNative: 5, pctPool: 6, source: 7, pvLatente: 8, pvLatentePct: 9 } as const;
type PosColIndex = typeof POS_COL[keyof typeof POS_COL];

/** Sum of the holdings' EUR values. */
export function sumValueEur(holdings: Holding[]): number {
  return holdings.reduce((sum, h) => sum + h.value_eur, 0);
}

/** Ascending comparison of two holdings for a sortable column of the pool table. */
export function makeHoldingsCompare(poolTotal: number, pvMap: Map<string, TickerCapitalGains>) {
  return (a: Holding, b: Holding, index: number): number => {
    switch (index as PosColIndex) {
      case POS_COL.ticker:   return compareText(a.ticker, b.ticker);
      case POS_COL.name:     return compareText(a.product_name, b.product_name);
      case POS_COL.totalEur: return a.value_eur - b.value_eur;
      case POS_COL.pctPool: {
        const pctA = poolTotal > 0 ? a.value_eur / poolTotal : 0;
        const pctB = poolTotal > 0 ? b.value_eur / poolTotal : 0;
        return pctA - pctB;
      }
      case POS_COL.pvLatente: {
        const pvA = pvMap.get(a.ticker)?.unrealized_pv ?? 0;
        const pvB = pvMap.get(b.ticker)?.unrealized_pv ?? 0;
        return pvA - pvB;
      }
      case POS_COL.pvLatentePct: {
        const dA = pvMap.get(a.ticker);
        const dB = pvMap.get(b.ticker);
        const pctA = dA && dA.cost_basis_eur !== 0 ? dA.unrealized_pv / dA.cost_basis_eur : 0;
        const pctB = dB && dB.cost_basis_eur !== 0 ? dB.unrealized_pv / dB.cost_basis_eur : 0;
        return pctA - pctB;
      }
      default: return 0;
    }
  };
}

/** Pool-level unrealized gain subtotals over the holdings that have capital-gains data. */
export function poolPvSubtotals(holdings: Holding[], pvMap: Map<string, TickerCapitalGains>) {
  const pvTotal = holdings.reduce((sum, h) => {
    const d = pvMap.get(h.ticker);
    return sum + (d ? d.unrealized_pv : 0);
  }, 0);
  const costTotal = holdings.reduce((sum, h) => {
    const d = pvMap.get(h.ticker);
    return sum + (d ? d.cost_basis_eur : 0);
  }, 0);
  const hasPvData = holdings.some((h) => pvMap.has(h.ticker));
  return { pvTotal, costTotal, hasPvData };
}

/** The derived figures one holding row displays. */
export function holdingRowFigures(h: Holding, poolTotal: number, pvData: TickerCapitalGains | undefined) {
  const pctOfPool = poolTotal > 0 ? (h.value_eur / poolTotal) * 100 : 0;
  const currency = h.currency || 'EUR';
  const valueNative = nativePositionValue(h, currency);
  const unrealizedPv = pvData?.unrealized_pv;
  const costBasis = pvData?.cost_basis_eur;
  const pvPct = pvData && costBasis !== undefined && costBasis !== 0
    ? (pvData.unrealized_pv / costBasis) * 100
    : undefined;
  return { pctOfPool, currency, valueNative, unrealizedPv, pvPct };
}
