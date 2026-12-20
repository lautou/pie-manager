// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fillMissingSnapshots } from '../api/admin';
import { invalidateLiveData, REFRESH_KEYS } from '../api/invalidation';
import { useSyncStatus } from './useSyncStatus';
import { useSyncStatusInvalidation } from './useSyncStatusInvalidation';

export { REFRESH_KEYS };

export const REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
/** Wait after the new day's snapshot fill before refreshing, so the snapshot is there. */
const SNAPSHOT_SETTLE_MS = 10_000;

export function useAutoRefresh(portfolioId: string | undefined) {
  const qc = useQueryClient();
  const lastDayRef = useRef(new Date().getDate());
  const { data: syncStatus } = useSyncStatus();

  useEffect(() => {
    if (!portfolioId) return;

    // 15-min UI refresh (fallback safety net): PgQueuer handles the price
    // sync on its own schedule; this ensures data doesn't go too stale even
    // if the sync-status-driven refresh below ever misses an update.
    const refreshId = setInterval(() => invalidateLiveData(qc), REFRESH_INTERVAL_MS);

    // Midnight check: every minute, detect day change → trigger snapshot fill
    let afterSnapshotId: ReturnType<typeof setTimeout> | undefined;
    const midnightId = setInterval(() => {
      const today = new Date().getDate();
      if (today !== lastDayRef.current) {
        lastDayRef.current = today;
        // New day detected — generate yesterday's snapshot silently
        fillMissingSnapshots().catch(() => {});
        // Refresh data after a short delay (let snapshot compute)
        afterSnapshotId = setTimeout(() => invalidateLiveData(qc), SNAPSHOT_SETTLE_MS);
      }
    }, 60_000);

    return () => {
      clearInterval(refreshId);
      clearInterval(midnightId);
      clearTimeout(afterSnapshotId);
    };
  }, [qc, portfolioId]);

  // Precise refresh: as soon as a new price sync completes (detected via
  // sync-status polling), invalidate immediately instead of waiting for the
  // blind 15-min timer above — which runs on its own clock, unrelated to
  // when PgQueuer's sync actually finishes.
  useSyncStatusInvalidation(portfolioId ? syncStatus?.finished_at : undefined, REFRESH_KEYS);
}
