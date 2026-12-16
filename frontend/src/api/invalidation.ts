// SPDX-License-Identifier: AGPL-3.0-or-later
// The lists of screens a change refreshes. Add a key here, never at a call site.
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { qk } from './queryKeys';
import type { Id } from './queryKeys';

export function invalidateKeys(qc: QueryClient, keys: QueryKey[]) {
  keys.forEach((queryKey) => qc.invalidateQueries({ queryKey }));
}

// After any transaction change: transactions affect balances, holdings, snapshots, dashboard
// KPIs, IRR, realized gains, the current-year tax simulation and pool allocation.
export function invalidatePortfolioQueries(qc: QueryClient, portfolioId: Id) {
  invalidateKeys(qc, [
    qk.transactions(portfolioId),
    qk.accountsSummary(portfolioId),
    qk.holdings(portfolioId),
    qk.holdingsHistory(portfolioId),
    qk.dashboard(portfolioId),
    // ['dashboard', pid] doesn't prefix-match ['dashboard', 'twrr-summary', pid]
    qk.twrrSummary(portfolioId),
    qk.tri(portfolioId),
    qk.capitalGainsOf(portfolioId),
    qk.fiscalCurrentYearPvOf(portfolioId),
    qk.poolAllocations(portfolioId),
    qk.snapshots(),
  ]);
}

// A pool's composition or target drives the dashboard and holdings pool figures, not just the
// Admin page's own lists: refresh all of them after any pool or pool-ticker change.
export function invalidatePoolDependents(qc: QueryClient) {
  invalidateKeys(qc, [
    qk.poolsRoot(), qk.poolProductsRoot(), qk.poolAllocationRoot(), qk.holdingsRoot(), qk.dashboardRoot(),
  ]);
}

// A broker's currencies set its wallets (accounts summary, dashboard liquidity) and is_cto
// decides which brokers count toward realized gains on the Tax page.
export function invalidateBrokerDependents(qc: QueryClient) {
  invalidateKeys(qc, [
    qk.brokers(), qk.accountsSummaryRoot(), qk.dashboardRoot(), qk.fiscalCurrentYearPvRoot(),
  ]);
}

export function invalidateBrokers(qc: QueryClient) {
  invalidateKeys(qc, [qk.brokers()]);
}

// Including fees in the CUMP changes every realized gain of that broker's sales.
export function invalidateCumpDependents(qc: QueryClient) {
  invalidateKeys(qc, [qk.brokers(), qk.capitalGainsRoot(), qk.fiscalCurrentYearPvRoot()]);
}

// Live portfolio data (prices, balances, positions): everything a price sync changes,
// including the unrealized gains and the IRR valued at today's prices.
export const REFRESH_KEYS: QueryKey[] = [
  qk.dashboardRoot(), qk.holdingsRoot(), qk.accountsSummaryRoot(), qk.capitalGainsRoot(),
  qk.poolAllocationRoot(), qk.triRoot(), qk.snapshots(), qk.syncStatus(),
];

export function invalidateLiveData(qc: QueryClient) {
  invalidateKeys(qc, REFRESH_KEYS);
}
