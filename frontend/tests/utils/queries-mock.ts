// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared pieces for tests that mock '../api/queries'.
import { vi } from 'vitest';

/**
 * Each mutation hook of the API layer and the plain API function it wraps. A mutation hook
 * returns a function with that call's own signature (see api/mutation.ts), so a mocked hook
 * simply hands back the module's (mocked or real) API function: tests keep asserting on
 * `createProduct`, `updateBrokerAPI`, etc.
 */
export const MUTATION_HOOKS: Record<string, string> = {
  useCreateBroker: 'createBrokerAPI',
  useUpdateBroker: 'updateBrokerAPI',
  useUpdateBrokerPortfolios: 'updateBrokerPortfoliosAPI',
  useUpdateBrokerDefaultFees: 'updateBrokerDefaultFeesAPI',
  useDeleteBroker: 'deleteBrokerAPI',
  useUpdateFXCommission: 'putFXCommission',
  useUpdateCommissionSaleRate: 'putCommissionSaleRate',
  useUpdateIncludeFeesInCump: 'putIncludeFeesInCump',
  useUpdateCommissionSchedule: 'putCommissionSchedule',
  useUpdateAllowedTickers: 'putAllowedTickers',
  useCreateProduct: 'createProduct',
  useUpdateProduct: 'updateProduct',
  useDeleteProduct: 'deleteProduct',
  useCreatePool: 'createPool',
  useUpdatePool: 'updatePool',
  useDeletePool: 'deletePool',
  useAddTickerToPool: 'addTickerToPool',
  useRemoveTickerFromPool: 'removeTickerFromPool',
  useCreateMacroRegion: 'createMacroRegion',
  useUpdateMacroRegion: 'updateMacroRegion',
  useDeleteMacroRegion: 'deleteMacroRegion',
  useCreateCountryPerfConfig: 'createCountryPerfConfig',
  useUpdateCountryPerfConfig: 'updateCountryPerfConfig',
  useDeleteCountryPerfConfig: 'deleteCountryPerfConfig',
  useCreateSectorPerfConfig: 'createSectorPerfConfig',
  useUpdateSectorPerfConfig: 'updateSectorPerfConfig',
  useDeleteSectorPerfConfig: 'deleteSectorPerfConfig',
  useCreateEquityPremiumConfig: 'createEquityPremiumConfig',
  useUpdateEquityPremiumConfig: 'updateEquityPremiumConfig',
  useDeleteEquityPremiumConfig: 'deleteEquityPremiumConfig',
  useCreateBondPerfConfig: 'createBondPerfConfig',
  useUpdateBondPerfConfig: 'updateBondPerfConfig',
  useDeleteBondPerfConfig: 'deleteBondPerfConfig',
  useRestoreBackup: 'restoreBackup',
};

/**
 * The value a mocked `useQuery`-based hook returns once its data has loaded:
 * `mockUseProducts.mockReturnValue(queryResult([makeProduct()]))`.
 */
export function queryResult<T>(data: T) {
  return { data, isLoading: false, isError: false };
}

/** Adds every mutation hook to a mocked module, each delegating to the module's own function. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function withMutationHooks<T extends Record<string, any>>(mod: T): T {
  const hooks = Object.fromEntries(Object.entries(MUTATION_HOOKS).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ([hook, fn]) => [hook, () => (...args: any[]) => mod[fn](...args)],
  ));
  return { ...hooks, ...mod };
}

/**
 * The '../api/queries' mock shared by the GlobalConfigPage tests: every hook the page reads is
 * a vi.fn the test configures, every write a resolved vi.fn, except the commission writes,
 * kept real so the tests can spy on apiClient.put.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createGlobalConfigQueriesMock(actual: Record<string, any>) {
  return withMutationHooks({
    useSystemSetting: vi.fn(),
    useSetSystemSetting: vi.fn(),
    useAllBrokers: vi.fn(),
    usePortfolios: vi.fn(),
    useProducts: vi.fn(),
    useMacroRegions: vi.fn(),
    useCountryPerfConfigs: vi.fn(),
    useSectorPerfConfigs: vi.fn(),
    useEquityPremiumConfigs: vi.fn(),
    useBondPerfConfigs: vi.fn(),
    useEtfComposition: () => ({ data: undefined, isLoading: false }),
    createBrokerAPI: vi.fn().mockResolvedValue({ id: 99, name: 'Test', currency: 'EUR', portfolio_ids: [], color: null }),
    updateBrokerAPI: vi.fn().mockResolvedValue({}),
    deleteBrokerAPI: vi.fn().mockResolvedValue(undefined),
    updateBrokerPortfoliosAPI: vi.fn().mockResolvedValue({}),
    updateBrokerDefaultFeesAPI: vi.fn().mockResolvedValue({}),
    putFXCommission: actual.putFXCommission,
    putCommissionSaleRate: actual.putCommissionSaleRate,
    putIncludeFeesInCump: actual.putIncludeFeesInCump,
    putCommissionSchedule: actual.putCommissionSchedule,
    putAllowedTickers: actual.putAllowedTickers,
    createProduct: vi.fn().mockResolvedValue({}),
    updateProduct: vi.fn().mockResolvedValue({}),
    deleteProduct: vi.fn().mockResolvedValue(undefined),
    createMacroRegion: vi.fn().mockResolvedValue({}),
    updateMacroRegion: vi.fn().mockResolvedValue({}),
    deleteMacroRegion: vi.fn().mockResolvedValue(undefined),
    createCountryPerfConfig: vi.fn().mockResolvedValue({}),
    updateCountryPerfConfig: vi.fn().mockResolvedValue({}),
    deleteCountryPerfConfig: vi.fn().mockResolvedValue(undefined),
    createSectorPerfConfig: vi.fn().mockResolvedValue({}),
    updateSectorPerfConfig: vi.fn().mockResolvedValue({}),
    deleteSectorPerfConfig: vi.fn().mockResolvedValue(undefined),
    createEquityPremiumConfig: vi.fn().mockResolvedValue({}),
    updateEquityPremiumConfig: vi.fn().mockResolvedValue({}),
    deleteEquityPremiumConfig: vi.fn().mockResolvedValue(undefined),
    createBondPerfConfig: vi.fn().mockResolvedValue({}),
    updateBondPerfConfig: vi.fn().mockResolvedValue({}),
    deleteBondPerfConfig: vi.fn().mockResolvedValue(undefined),
  });
}
