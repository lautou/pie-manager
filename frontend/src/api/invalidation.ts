// SPDX-License-Identifier: AGPL-3.0-or-later
// The lists of screens a change refreshes. Add a key here, never at a call site.
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { qk } from './queryKeys';
import type { Id } from './queryKeys';

export function invalidateKeys(qc: QueryClient, keys: QueryKey[]) {
  keys.forEach((queryKey) => qc.invalidateQueries({ queryKey }));
}

// After any transaction change: transactions affect balances, holdings, snapshots, dashboard
// KPIs, realized gains, the current-year tax simulation and pool allocation.
export function invalidatePortfolioQueries(qc: QueryClient, portfolioId: Id) {
  invalidateKeys(qc, [
    qk.transactions(portfolioId),
    qk.accountsSummary(portfolioId),
    qk.holdings(portfolioId),
    qk.holdingsHistory(portfolioId),
    qk.dashboard(portfolioId),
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

// A broker's popup also saves whether its fees go into the CUMP, which changes every realized
// gain of that broker's sales.
export function invalidateBrokerSaveDependents(qc: QueryClient) {
  invalidateKeys(qc, [
    qk.brokers(), qk.accountsSummaryRoot(), qk.dashboardRoot(), qk.fiscalCurrentYearPvRoot(), qk.capitalGainsRoot(),
  ]);
}

// Live portfolio data (prices, balances, positions): everything a price sync changes,
// including the unrealized gains valued at today's prices and the current-year tax simulation.
export const REFRESH_KEYS: QueryKey[] = [
  qk.dashboardRoot(), qk.holdingsRoot(), qk.accountsSummaryRoot(), qk.capitalGainsRoot(),
  qk.fiscalCurrentYearPvRoot(), qk.poolAllocationRoot(), qk.snapshots(), qk.syncStatus(),
];

export function invalidateLiveData(qc: QueryClient) {
  invalidateKeys(qc, REFRESH_KEYS);
}

// A manual price is live data too, plus the ticker's own price history.
export function invalidatePriceDependents(qc: QueryClient, ticker: string) {
  invalidateKeys(qc, [qk.prices(ticker), ...REFRESH_KEYS]);
}

export function invalidateProducts(qc: QueryClient) {
  invalidateKeys(qc, [qk.products()]);
}

// A product's name, currency or type shows on the Positions and Comptes pages too.
export function invalidateProductDependents(qc: QueryClient) {
  invalidateKeys(qc, [qk.products(), qk.holdingsRoot(), qk.accountsSummaryRoot()]);
}

export function invalidatePortfolios(qc: QueryClient) {
  invalidateKeys(qc, [qk.portfolios()]);
}

export function invalidateCarryForwards(qc: QueryClient, portfolioId: Id) {
  invalidateKeys(qc, [qk.fiscalCarryForwards(portfolioId)]);
}

// Every macro chart computed from the daily macro sync or the region list (growth, inflation,
// and the quadrant built from both).
export const MACRO_INDICATOR_KEYS: QueryKey[] = [
  qk.macroGrowthRoot(), qk.macroInflationRoot(), qk.macroQuadrantRoot(),
];

// The data a system setting changes beyond its own value: the moving-average length and the
// oil/gold tickers (and their legend names) feed every macro chart, the top N trims the
// country leaderboard.
const SETTING_DEPENDENTS: { matches: (key: string) => boolean; keys: QueryKey[] }[] = [
  { matches: (key) => key === 'macro.ma_years' || key.startsWith('macro.ticker.'), keys: MACRO_INDICATOR_KEYS },
  { matches: (key) => key === 'country_perf.top_n', keys: [qk.countryPerformance()] },
];

export function invalidateSystemSetting(qc: QueryClient, key: string) {
  invalidateKeys(qc, [
    qk.systemSetting(key),
    ...SETTING_DEPENDENTS.filter((d) => d.matches(key)).flatMap((d) => d.keys),
  ]);
}

// Recomputed daily snapshots feed the history and TWRR (under ['snapshots']) and the dashboard.
export function invalidateSnapshotDependents(qc: QueryClient) {
  invalidateKeys(qc, [qk.snapshots(), qk.dashboardRoot()]);
}

// A restored backup replaces every table: nothing cached is still valid.
export function invalidateAll(qc: QueryClient) {
  qc.invalidateQueries();
}
