// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import { fetchIndicatorSyncStatus } from '../api/indicators';
import { qk } from '../api/queryKeys';
import type { SyncStatus } from '../types';

/** Poll faster while a refresh is running, so the "Actualiser maintenant" button and
 * status badge flip back to idle promptly instead of waiting up to 60s. Shared by every
 * once-a-day background sync-status hook built via makeSyncStatusHook below. */
export function macroRefetchInterval(query: { state: { data?: SyncStatus } }): number {
  return query.state.data?.status === 'running' ? 3_000 : 60_000;
}

/** Same shape as useSyncStatus (SyncStatus), different endpoint/queryKey — a once-a-day
 * background task, polled less aggressively than live prices. */
function makeSyncStatusHook(endpoint: string, queryKey: QueryKey) {
  return function useSyncStatusHook() {
    return useQuery<SyncStatus>({
      queryKey,
      queryFn: () => fetchIndicatorSyncStatus(endpoint),
      refetchInterval: macroRefetchInterval,
      staleTime: 30_000,
    });
  };
}

export const useMacroSyncStatus = makeSyncStatusHook('/api/indicators/sync-status', qk.macroSyncStatus());

export const useCountryPerfSyncStatus = makeSyncStatusHook(
  '/api/indicators/country-performance/sync-status', qk.countryPerfSyncStatus(),
);

export const useSectorPerfSyncStatus = makeSyncStatusHook(
  '/api/indicators/sector-performance/sync-status', qk.sectorPerfSyncStatus(),
);

export const useEquityPremiumSyncStatus = makeSyncStatusHook(
  '/api/indicators/equity-premium/sync-status', qk.equityPremiumSyncStatus(),
);

export const useBondPerfSyncStatus = makeSyncStatusHook(
  '/api/indicators/bond-performance/sync-status', qk.bondPerfSyncStatus(),
);
