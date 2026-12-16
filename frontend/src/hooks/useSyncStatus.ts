// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import { fetchSyncStatus } from '../api/admin';
import { qk } from '../api/queryKeys';
import type { SyncStatus } from '../types';
import { formatLocaleDate, formatLocaleTime } from '../utils/format';

export type { SyncStatus };

export function useSyncStatus() {
  return useQuery<SyncStatus>({
    queryKey: qk.syncStatus(),
    queryFn: fetchSyncStatus,
    refetchInterval: 60_000,   // poll every 60 s
    staleTime: 30_000,
  });
}

/** Format finished_at as "HH:MM" local time. Returns null if not available. */
export function formatSyncTime(status: SyncStatus | undefined): string | null {
  const ts = status?.finished_at ?? status?.started_at;
  if (!ts) return null;
  return formatLocaleTime(new Date(ts), { hour: '2-digit', minute: '2-digit' });
}

/** Format finished_at as "JJ/MM HH:MM" when it's a different day */
export function formatSyncDateTime(status: SyncStatus | undefined): string | null {
  const ts = status?.finished_at ?? status?.started_at;
  if (!ts) return null;
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return formatLocaleTime(d, { hour: '2-digit', minute: '2-digit' });
  }
  return formatLocaleDate(d, { day: '2-digit', month: '2-digit' })
    + ' ' + formatLocaleTime(d, { hour: '2-digit', minute: '2-digit' });
}
