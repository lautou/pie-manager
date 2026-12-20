// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { makeCrudHooks } from './crud';
import { MACRO_INDICATOR_KEYS } from './invalidation';
import type {
  BondPerfConfig, BondPerformanceEntry, CountryPerfConfig, CountryPerformanceEntry,
  EquityPremiumConfig, EquityPremiumEntry, MacroRegionConfig, QuadrantIndicator, RatioIndicator,
  SectorPerfConfig, SectorPerformanceEntry, SyncStatus,
} from '../types';

// ── Macro indicators (global, portfolio-independent) ────────────────────────

export function useGrowthIndicator(region: string) {
  return useQuery<RatioIndicator>({
    queryKey: qk.macroGrowth(region),
    enabled: !!region, // the pages pick a region once the regions list has loaded (issue #210)
    queryFn: async () =>
      (await apiClient.get<RatioIndicator>('/api/indicators/growth', { params: { region } })).data,
    staleTime: 60 * 60 * 1000, // refreshed once a day server-side
  });
}

export function useInflationIndicator(region: string) {
  return useQuery<RatioIndicator>({
    queryKey: qk.macroInflation(region),
    enabled: !!region, // the pages pick a region once the regions list has loaded (issue #210)
    queryFn: async () =>
      (await apiClient.get<RatioIndicator>('/api/indicators/inflation', { params: { region } })).data,
    staleTime: 60 * 60 * 1000,
  });
}

export function useQuadrant(region: string) {
  return useQuery<QuadrantIndicator>({
    queryKey: qk.macroQuadrant(region),
    enabled: !!region, // the pages pick a region once the regions list has loaded (issue #210)
    queryFn: async () =>
      (await apiClient.get<QuadrantIndicator>('/api/indicators/quadrant', { params: { region } })).data,
    staleTime: 60 * 60 * 1000, // refreshed once a day server-side, same as growth/inflation
  });
}

const macroRegionCrud = makeCrudHooks<MacroRegionConfig>(
  '/api/indicators/regions', qk.macroRegions(), MACRO_INDICATOR_KEYS,
);
export const useMacroRegions = macroRegionCrud.useList;
export const createMacroRegion = macroRegionCrud.create;
export const updateMacroRegion = macroRegionCrud.update;
export const deleteMacroRegion = macroRegionCrud.delete;
export const useCreateMacroRegion = macroRegionCrud.useCreate;
export const useUpdateMacroRegion = macroRegionCrud.useUpdate;
export const useDeleteMacroRegion = macroRegionCrud.useDelete;

// ── Country performance leaderboard (global, portfolio-independent) ────────

export function useCountryPerformance() {
  return useQuery<CountryPerformanceEntry[]>({
    queryKey: qk.countryPerformance(),
    queryFn: async () =>
      (await apiClient.get<CountryPerformanceEntry[]>('/api/indicators/country-performance')).data,
    staleTime: 60 * 60 * 1000, // refreshed once a day server-side
  });
}

const countryPerfCrud = makeCrudHooks<CountryPerfConfig>(
  '/api/indicators/country-performance/countries', qk.countryPerfConfigs(), [qk.countryPerformance()],
);
export const useCountryPerfConfigs = countryPerfCrud.useList;
export const createCountryPerfConfig = countryPerfCrud.create;
export const updateCountryPerfConfig = countryPerfCrud.update;
export const deleteCountryPerfConfig = countryPerfCrud.delete;
export const useCreateCountryPerfConfig = countryPerfCrud.useCreate;
export const useUpdateCountryPerfConfig = countryPerfCrud.useUpdate;
export const useDeleteCountryPerfConfig = countryPerfCrud.useDelete;

// ── Sector performance (global, portfolio-independent) ──────────────────────

export function useSectorPerformance() {
  return useQuery<SectorPerformanceEntry[]>({
    queryKey: qk.sectorPerformance(),
    queryFn: async () =>
      (await apiClient.get<SectorPerformanceEntry[]>('/api/indicators/sector-performance')).data,
    staleTime: 60 * 60 * 1000, // refreshed once a day server-side
  });
}

const sectorPerfCrud = makeCrudHooks<SectorPerfConfig>(
  '/api/indicators/sector-performance/sectors', qk.sectorPerfConfigs(), [qk.sectorPerformance()],
);
export const useSectorPerfConfigs = sectorPerfCrud.useList;
export const createSectorPerfConfig = sectorPerfCrud.create;
export const updateSectorPerfConfig = sectorPerfCrud.update;
export const deleteSectorPerfConfig = sectorPerfCrud.delete;
export const useCreateSectorPerfConfig = sectorPerfCrud.useCreate;
export const useUpdateSectorPerfConfig = sectorPerfCrud.useUpdate;
export const useDeleteSectorPerfConfig = sectorPerfCrud.useDelete;

// ── Equity risk premium (global, portfolio-independent) ─────────────────────

export function useEquityPremium() {
  return useQuery<EquityPremiumEntry[]>({
    queryKey: qk.equityPremium(),
    queryFn: async () =>
      (await apiClient.get<EquityPremiumEntry[]>('/api/indicators/equity-premium')).data,
    staleTime: 60 * 60 * 1000, // refreshed once a day server-side
  });
}

const equityPremiumCrud = makeCrudHooks<EquityPremiumConfig>(
  '/api/indicators/equity-premium/countries', qk.equityPremiumConfigs(), [qk.equityPremium()],
);
export const useEquityPremiumConfigs = equityPremiumCrud.useList;
export const createEquityPremiumConfig = equityPremiumCrud.create;
export const updateEquityPremiumConfig = equityPremiumCrud.update;
export const deleteEquityPremiumConfig = equityPremiumCrud.delete;
export const useCreateEquityPremiumConfig = equityPremiumCrud.useCreate;
export const useUpdateEquityPremiumConfig = equityPremiumCrud.useUpdate;
export const useDeleteEquityPremiumConfig = equityPremiumCrud.useDelete;

// ── Sovereign bond market performance (global, portfolio-independent) ───────

export function useBondPerformance() {
  return useQuery<BondPerformanceEntry[]>({
    queryKey: qk.bondPerformance(),
    queryFn: async () =>
      (await apiClient.get<BondPerformanceEntry[]>('/api/indicators/bond-performance')).data,
    staleTime: 60 * 60 * 1000, // refreshed once a day server-side
  });
}

const bondPerfCrud = makeCrudHooks<BondPerfConfig>(
  '/api/indicators/bond-performance/countries', qk.bondPerfConfigs(), [qk.bondPerformance()],
);
export const useBondPerfConfigs = bondPerfCrud.useList;
export const createBondPerfConfig = bondPerfCrud.create;
export const updateBondPerfConfig = bondPerfCrud.update;
export const deleteBondPerfConfig = bondPerfCrud.delete;
export const useCreateBondPerfConfig = bondPerfCrud.useCreate;
export const useUpdateBondPerfConfig = bondPerfCrud.useUpdate;
export const useDeleteBondPerfConfig = bondPerfCrud.useDelete;

// Status of a once-a-day background indicator sync (same shape as the price sync status).
export async function fetchIndicatorSyncStatus(endpoint: string): Promise<SyncStatus> {
  return (await apiClient.get<SyncStatus>(endpoint)).data;
}
