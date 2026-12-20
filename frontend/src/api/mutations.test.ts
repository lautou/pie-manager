// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The mutation hooks built on useInvalidatingMutation: each sends its request and, once it
 * succeeds, refreshes exactly the screens it affects. Also the query-key factory and the
 * invalidation helpers they share.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { makeWrapper } from '../../tests/utils/react-query-wrapper';
import { MUTATION_HOOKS } from '../../tests/utils/queries-mock';
import apiClient from './client';
import * as queries from './queries';
import {
  qk, invalidateKeys, invalidateLiveData, REFRESH_KEYS, useInvalidatingMutation,
  useCreateBroker, useUpdateBroker, useUpdateBrokerPortfolios, useUpdateBrokerDefaultFees, useDeleteBroker,
  useUpdateFXCommission, useUpdateCommissionSaleRate, useUpdateIncludeFeesInCump,
  useUpdateCommissionSchedule, useUpdateAllowedTickers,
  putFXCommission, putCommissionSaleRate, putIncludeFeesInCump, putCommissionSchedule, putAllowedTickers,
  useCreateProduct, useUpdateProduct, useDeleteProduct,
  useCreatePool, useUpdatePool, useDeletePool, useAddTickerToPool, useRemoveTickerFromPool,
  useCreateMacroRegion, useUpdateMacroRegion, useDeleteMacroRegion,
  useCreateCountryPerfConfig, useUpdateCountryPerfConfig, useDeleteCountryPerfConfig,
  useCreateSectorPerfConfig, useUpdateSectorPerfConfig, useDeleteSectorPerfConfig,
  useCreateEquityPremiumConfig, useUpdateEquityPremiumConfig, useDeleteEquityPremiumConfig,
  useCreateBondPerfConfig, useUpdateBondPerfConfig, useDeleteBondPerfConfig,
  useAppVersion, fetchSyncStatus, refreshPrices, fillMissingSnapshots, restoreBackup,
  useRestoreBackup, useSnapshotsRecomputed, useSetSystemSetting, useCreatePrice,
  invalidateSystemSetting,
  simulateRebalancing,
} from './queries';

vi.mock('./client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const mockGet = vi.mocked(apiClient.get);
const mockPost = vi.mocked(apiClient.post);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);

// A hook's call, with a spied QueryClient: returns the keys it invalidated.
async function invalidatedBy<A extends unknown[]>(
  useHook: () => (...args: A) => Promise<unknown>, ...args: A
) {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
  const { result } = renderHook(() => useHook(), { wrapper: makeWrapper(qc) });
  await result.current(...args);
  return spy.mock.calls.map(([filters]) => filters?.queryKey);
}

// A hook returning a no-argument callback: calls it and returns the keys it invalidated.
function invalidatedBySync(useHook: () => () => void) {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
  const { result } = renderHook(() => useHook(), { wrapper: makeWrapper(qc) });
  result.current();
  return spy.mock.calls.map(([filters]) => filters?.queryKey);
}

const BROKER_DEPENDENTS = [['brokers'], ['accounts-summary'], ['dashboard'], ['fiscal-current-year-pv']];
const POOL_DEPENDENTS = [['pools'], ['pool-products'], ['pool-allocation'], ['holdings'], ['dashboard']];

beforeEach(() => {
  vi.clearAllMocks();
  mockPost.mockResolvedValue({ data: { id: 1 } });
  mockPut.mockResolvedValue({ data: {} });
  mockDelete.mockResolvedValue({ data: undefined });
});

describe('query keys', () => {
  it('give a number and a string portfolio id the same key', () => {
    expect(qk.dashboard(1)).toEqual(qk.dashboard('1'));
    expect(qk.transactionList(3, { ticker: 'STKA.PA' })).toEqual(['transactions', '3', { ticker: 'STKA.PA' }]);
    expect(qk.fiscalCarryForwards(2)).toEqual(['fiscal-carry-forward', '2']);
  });

  it('keep a missing portfolio id as is', () => {
    expect(qk.holdings(undefined)).toEqual(['holdings', undefined]);
    expect(qk.holdings(null)).toEqual(['holdings', null]);
  });
});

describe('invalidation helpers', () => {
  it('invalidateKeys invalidates each key', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    invalidateKeys(qc, [['a'], ['b', '1']]);
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([['a'], ['b', '1']]);
  });

  it('invalidateLiveData refreshes every live-data key', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    invalidateLiveData(qc);
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual(REFRESH_KEYS);
  });
});

describe('useInvalidatingMutation', () => {
  it('returns the call result and refreshes nothing when the call fails', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const invalidate = vi.fn();
    const ok = async (n: number) => n * 2;
    const ko = async () => { throw new Error('refused'); };
    const { result } = renderHook(() => ({
      ok: useInvalidatingMutation(ok, invalidate), ko: useInvalidatingMutation(ko, invalidate),
    }), { wrapper: makeWrapper(qc) });

    await expect(result.current.ok(21)).resolves.toBe(42);
    expect(invalidate).toHaveBeenCalledWith(qc, 21);
    invalidate.mockClear();
    await expect(result.current.ko()).rejects.toThrow('refused');
    expect(invalidate).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('broker mutations', () => {
  it('creating or editing a broker refreshes its wallets and the Tax page too', async () => {
    expect(await invalidatedBy(useCreateBroker, { name: 'B', currency: 'EUR' })).toEqual(BROKER_DEPENDENTS);
    expect(mockPost).toHaveBeenCalledWith('/api/brokers/', { name: 'B', currency: 'EUR' });
    expect(await invalidatedBy(useUpdateBroker, 4, { is_cto: true })).toEqual(BROKER_DEPENDENTS);
    expect(mockPut).toHaveBeenCalledWith('/api/brokers/4', { is_cto: true });
  });

  it('(un)linking a portfolio refreshes its accounts and wallets too', async () => {
    expect(await invalidatedBy(useUpdateBrokerPortfolios, 4, [1])).toEqual(BROKER_DEPENDENTS);
    expect(mockPut).toHaveBeenCalledWith('/api/brokers/4/portfolios', { portfolio_ids: [1] });
  });

  it.each([
    ['useUpdateBrokerDefaultFees', useUpdateBrokerDefaultFees, [4, ['FRAIS.X']], ['/api/brokers/4/default-fees', { default_fee_tickers: ['FRAIS.X'] }]],
    ['useUpdateFXCommission', useUpdateFXCommission, [4, { monthly_free_eur: null, above_monthly_rate: 0.01, weekend_rate: null }],
      ['/api/brokers/4/fx-commission', { monthly_free_eur: null, above_monthly_rate: 0.01, weekend_rate: null }]],
    ['useUpdateCommissionSaleRate', useUpdateCommissionSaleRate, [4, 0.2], ['/api/brokers/4/sale-rate', { commission_sale_rate: 0.2 }]],
    ['useUpdateCommissionSchedule', useUpdateCommissionSchedule, [4, []], ['/api/brokers/4/commission', { commission_schedule: [] }]],
    ['useUpdateAllowedTickers', useUpdateAllowedTickers, [4, null], ['/api/brokers/4/allowed-tickers', { allowed_tickers: null }]],
  ] as const)('%s PUTs and refreshes the broker list only', async (_name, hook, args, put) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await invalidatedBy(hook as any, ...args)).toEqual([['brokers']]);
    expect(mockPut).toHaveBeenCalledWith(...put);
  });

  it('including fees in the CUMP also refreshes realized gains and the Tax page', async () => {
    expect(await invalidatedBy(useUpdateIncludeFeesInCump, 4, true))
      .toEqual([['brokers'], ['capital-gains'], ['fiscal-current-year-pv']]);
    expect(mockPut).toHaveBeenCalledWith('/api/brokers/4/include-fees', { include_fees_in_cump: true });
  });

  it('deleting a broker refreshes the same screens as creating one', async () => {
    expect(await invalidatedBy(useDeleteBroker, 4)).toEqual(BROKER_DEPENDENTS);
    expect(mockDelete).toHaveBeenCalledWith('/api/brokers/4');
  });

  it('the plain commission calls resolve to nothing', async () => {
    await expect(putFXCommission(1, { monthly_free_eur: 5, above_monthly_rate: 0, weekend_rate: 0 })).resolves.toBeUndefined();
    await expect(putCommissionSaleRate(1, 0)).resolves.toBeUndefined();
    await expect(putIncludeFeesInCump(1, false)).resolves.toBeUndefined();
    await expect(putCommissionSchedule(1, [])).resolves.toBeUndefined();
    await expect(putAllowedTickers(1, ['A'])).resolves.toBeUndefined();
  });
});

describe('product mutations refresh the product list', () => {
  it.each([
    ['create', useCreateProduct, [{ ticker: 'X', name: 'X', category: 'Actif', currency: 'EUR' }]],
    ['delete', useDeleteProduct, ['X']],
  ] as const)('%s', async (_name, hook, args) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await invalidatedBy(hook as any, ...args)).toEqual([['products']]);
  });

  it('update also refreshes the Positions and Comptes pages showing the product', async () => {
    expect(await invalidatedBy(useUpdateProduct, 'X', { name: 'Y' }))
      .toEqual([['products'], ['holdings'], ['accounts-summary']]);
  });
});

describe('pool mutations refresh every screen showing pool figures', () => {
  it.each([
    ['create', useCreatePool, [{ portfolio_id: 1, name: 'P', strategy: 'Offensive', target_pct: 0.2, is_active: true, color: null }]],
    ['update', useUpdatePool, [1, { target_pct: 0.3 }]],
    ['delete', useDeletePool, [1]],
    ['add ticker', useAddTickerToPool, [1, 'STKA.PA']],
    ['remove ticker', useRemoveTickerFromPool, [1, 'STKA.PA']],
  ] as const)('%s', async (_name, hook, args) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await invalidatedBy(hook as any, ...args)).toEqual(POOL_DEPENDENTS);
  });
});

describe('code-keyed universe mutations refresh the list and the figures computed from it', () => {
  const cases = [
    ['macro regions', [useCreateMacroRegion, useUpdateMacroRegion, useDeleteMacroRegion], '/api/indicators/regions',
      [['macro-regions'], ['macro-growth'], ['macro-inflation'], ['macro-quadrant']]],
    ['country performance', [useCreateCountryPerfConfig, useUpdateCountryPerfConfig, useDeleteCountryPerfConfig],
      '/api/indicators/country-performance/countries', [['country-perf-configs'], ['country-performance']]],
    ['sector performance', [useCreateSectorPerfConfig, useUpdateSectorPerfConfig, useDeleteSectorPerfConfig],
      '/api/indicators/sector-performance/sectors', [['sector-perf-configs'], ['sector-performance']]],
    ['equity premium', [useCreateEquityPremiumConfig, useUpdateEquityPremiumConfig, useDeleteEquityPremiumConfig],
      '/api/indicators/equity-premium/countries', [['equity-premium-configs'], ['equity-premium']]],
    ['bond performance', [useCreateBondPerfConfig, useUpdateBondPerfConfig, useDeleteBondPerfConfig],
      '/api/indicators/bond-performance/countries', [['bond-perf-configs'], ['bond-performance']]],
  ] as const;

  it.each(cases)('%s', async (_name, [useCreate, useUpdate, useDelete], path, keys) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = { code: 'de' } as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [create, update, remove] = [useCreate, useUpdate, useDelete] as any[];
    expect(await invalidatedBy(create, body)).toEqual(keys);
    expect(mockPost).toHaveBeenCalledWith(path, body);
    expect(await invalidatedBy(update, 'de', {})).toEqual(keys);
    expect(mockPut).toHaveBeenCalledWith(`${path}/de`, {});
    expect(await invalidatedBy(remove, 'de')).toEqual(keys);
    expect(mockDelete).toHaveBeenCalledWith(`${path}/de`);
  });
});

describe('admin calls', () => {
  it('useAppVersion fetches the backend version', async () => {
    mockGet.mockResolvedValueOnce({ data: { version: '1.2.3' } });
    const { result } = renderHook(() => useAppVersion(), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.data).toEqual({ version: '1.2.3' }));
    expect(mockGet).toHaveBeenCalledWith('/api/admin/version');
  });

  it('fetchSyncStatus, refreshPrices and fillMissingSnapshots call their endpoints', async () => {
    mockGet.mockResolvedValueOnce({ data: { status: 'idle' } });
    await expect(fetchSyncStatus()).resolves.toEqual({ status: 'idle' });
    expect(mockGet).toHaveBeenCalledWith('/api/admin/sync-status');
    await refreshPrices();
    expect(mockPost).toHaveBeenCalledWith('/api/admin/refresh-prices');
    await fillMissingSnapshots();
    expect(mockPost).toHaveBeenCalledWith('/api/admin/fill-missing-snapshots');
  });

  it('restoreBackup uploads the file as multipart form data', async () => {
    const file = new File(['x'], 'b.dump');
    await restoreBackup(file);
    const [url, form, config] = mockPost.mock.calls[0];
    expect(url).toBe('/api/admin/restore');
    expect((form as FormData).get('file')).toBe(file);
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' } });
  });

  it('simulateRebalancing posts the simulation inputs and returns the result', async () => {
    mockPost.mockResolvedValueOnce({ data: { total_after: 10 } });
    const body = { portfolio_id: 1, external_injection: 100, commission_pct: 0, commission_min: 0 };
    await expect(simulateRebalancing(body)).resolves.toEqual({ total_after: 10 });
    expect(mockPost).toHaveBeenCalledWith('/api/dashboard/rebalancing', body);
  });
});

describe('price, setting and admin mutations', () => {
  it('a manual price refreshes its history and every live-data screen', async () => {
    mockPost.mockResolvedValueOnce({ data: { ticker: 'STKA.PA' } });
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { result } = renderHook(() => useCreatePrice(), { wrapper: makeWrapper(qc) });
    await result.current.mutateAsync({ ticker: 'STKA.PA', date: '2026-01-02', price: 10, currency: 'EUR' });
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([['prices', 'STKA.PA'], ...REFRESH_KEYS]);
  });

  it('the live-data keys include the current-year tax simulation', () => {
    expect(REFRESH_KEYS).toContainEqual(['fiscal-current-year-pv']);
  });

  it.each([
    ['ttf_rate', [['system-setting', 'ttf_rate']]],
    ['macro.ma_years', [['system-setting', 'macro.ma_years'], ['macro-growth'], ['macro-inflation'], ['macro-quadrant']]],
    ['macro.ticker.oil', [['system-setting', 'macro.ticker.oil'], ['macro-growth'], ['macro-inflation'], ['macro-quadrant']]],
    ['macro.ticker.gold.label', [['system-setting', 'macro.ticker.gold.label'], ['macro-growth'], ['macro-inflation'], ['macro-quadrant']]],
    ['country_perf.top_n', [['system-setting', 'country_perf.top_n'], ['country-performance']]],
  ])('saving the %s setting refreshes it and the data computed from it', (key, keys) => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    invalidateSystemSetting(qc, key);
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual(keys);
  });

  it('useSetSystemSetting refreshes the setting\'s dependents once saved', async () => {
    mockPut.mockResolvedValueOnce({ data: { key: 'country_perf.top_n', value: '10' } });
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { result } = renderHook(() => useSetSystemSetting(), { wrapper: makeWrapper(qc) });
    await result.current.mutateAsync({ key: 'country_perf.top_n', value: '10' });
    expect(spy.mock.calls.map(([f]) => f?.queryKey))
      .toEqual([['system-setting', 'country_perf.top_n'], ['country-performance']]);
  });

  it('a restored backup refreshes every cached query', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { result } = renderHook(() => useRestoreBackup(), { wrapper: makeWrapper(qc) });
    await result.current(new File(['x'], 'b.dump'));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith();
  });

  it('a finished snapshot recompute refreshes the snapshots, TWRR and dashboard', () => {
    expect(invalidatedBySync(useSnapshotsRecomputed)).toEqual([['snapshots'], ['dashboard']]);
  });
});

describe('the shared test mock (tests/utils/queries-mock.ts)', () => {
  it('maps every mutation hook to the API function it wraps', () => {
    const exported = queries as Record<string, unknown>;
    for (const [hook, fn] of Object.entries(MUTATION_HOOKS)) {
      expect(typeof exported[hook], hook).toBe('function');
      expect(typeof exported[fn], fn).toBe('function');
    }
  });
});
