// SPDX-License-Identifier: AGPL-3.0-or-later
// Every React Query key the app uses, in one place. Hooks build their key here and every
// invalidation helper targets a key built here, so a renamed or mistyped key can't silently
// stop refreshing a screen. Portfolio ids are normalised to strings: a page gets the id from
// the URL (a string) while the API returns a number, and TanStack compares keys strictly.
export type Id = number | string | undefined | null;

const pid = (id: Id) => (id === undefined || id === null ? id : String(id));

export const qk = {
  appVersion: () => ['app-version'],

  portfolios: () => ['portfolios'],
  portfolio: (id: Id) => ['portfolios', pid(id)],

  brokers: () => ['brokers'],
  portfolioBrokers: (id: Id) => ['brokers', pid(id)],
  allBrokers: () => ['brokers', 'all'],
  accountsSummaryRoot: () => ['accounts-summary'],
  accountsSummary: (id: Id) => ['accounts-summary', pid(id)],

  products: () => ['products'],

  transactions: (id: Id) => ['transactions', pid(id)],
  transactionList: (id: Id, filters?: object) => ['transactions', pid(id), filters],
  linkedFees: (id: Id, transactionId: number | undefined) =>
    ['transactions', pid(id), 'linked-fees', transactionId],

  poolsRoot: () => ['pools'],
  pools: (id: Id) => ['pools', pid(id)],
  poolProductsRoot: () => ['pool-products'],
  poolProducts: (poolId: number | null) => ['pool-products', poolId],
  poolAllocationRoot: () => ['pool-allocation'],
  poolAllocations: (id: Id) => ['pool-allocation', pid(id)],
  poolAllocation: (id: Id, poolId: number | null) => ['pool-allocation', pid(id), poolId],

  prices: (ticker: string | undefined) => ['prices', ticker],

  holdingsRoot: () => ['holdings'],
  holdings: (id: Id) => ['holdings', pid(id)],
  holdingsHistory: (id: Id) => ['holdings-history', pid(id)],
  holdingsAtDate: (id: Id, snapDate: string | null) => ['holdings-history', pid(id), snapDate],
  etfComposition: (ticker: string | undefined) => ['etf-composition', ticker],

  macroGrowthRoot: () => ['macro-growth'],
  macroGrowth: (region: string) => ['macro-growth', region],
  macroInflationRoot: () => ['macro-inflation'],
  macroInflation: (region: string) => ['macro-inflation', region],
  macroQuadrant: (region: string) => ['macro-quadrant', region],
  macroRegions: () => ['macro-regions'],
  countryPerformance: () => ['country-performance'],
  countryPerfConfigs: () => ['country-perf-configs'],
  sectorPerformance: () => ['sector-performance'],
  sectorPerfConfigs: () => ['sector-perf-configs'],
  equityPremium: () => ['equity-premium'],
  equityPremiumConfigs: () => ['equity-premium-configs'],
  bondPerformance: () => ['bond-performance'],
  bondPerfConfigs: () => ['bond-perf-configs'],

  triRoot: () => ['tri'],
  tri: (id: Id) => ['tri', pid(id)],
  dashboardRoot: () => ['dashboard'],
  dashboard: (id: Id) => ['dashboard', pid(id)],
  twrrSummary: (id: Id) => ['dashboard', 'twrr-summary', pid(id)],

  snapshots: () => ['snapshots'],
  dailySnapshots: (id: Id, dateFrom?: string, dateTo?: string) =>
    ['snapshots', 'daily', pid(id), dateFrom, dateTo],
  monthlySnapshots: (id: Id) => ['snapshots', 'monthly', pid(id)],
  dailyWithPools: (id: Id, dateFrom?: string) => ['snapshots', 'daily-with-pools', pid(id), dateFrom],
  twrr: (id: Id) => ['snapshots', 'twrr', pid(id)],

  capitalGainsRoot: () => ['capital-gains'],
  capitalGainsOf: (id: Id) => ['capital-gains', pid(id)],
  capitalGains: (id: Id, accountId?: number) => ['capital-gains', pid(id), accountId],
  fiscalCarryForwards: (id: Id) => ['fiscal-carry-forward', pid(id)],
  fiscalCurrentYearPvRoot: () => ['fiscal-current-year-pv'],
  fiscalCurrentYearPvOf: (id: Id) => ['fiscal-current-year-pv', pid(id)],
  fiscalCurrentYearPv: (id: Id, year?: number) => ['fiscal-current-year-pv', pid(id), year],

  githubUpdateStatus: () => ['github-update-status'],
  systemSetting: (key: string) => ['system-setting', key],
  syncStatus: () => ['sync-status'],
  macroSyncStatus: () => ['macro-sync-status'],
  countryPerfSyncStatus: () => ['country-perf-sync-status'],
  sectorPerfSyncStatus: () => ['sector-perf-sync-status'],
  equityPremiumSyncStatus: () => ['equity-premium-sync-status'],
  bondPerfSyncStatus: () => ['bond-perf-sync-status'],
};
