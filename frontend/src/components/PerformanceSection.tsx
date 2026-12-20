// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { QueryKey } from '@tanstack/react-query';
import { useSyncStatusInvalidation } from '../hooks/useSyncStatusInvalidation';
import { formatSyncDateTime } from '../hooks/useSyncStatus';
import type { SyncStatus } from '../types';
import PerformanceBarChart, { type PerformanceChartDatum } from './PerformanceBarChart';
import './indicators.css';

interface PerformanceSectionProps<T> {
  /** The section's data hook (e.g. useCountryPerformance). */
  useData: () => { data: T[] | undefined; isLoading: boolean };
  /** The hook polling the background sync that refreshes this data. */
  useSyncStatus: () => { data: SyncStatus | undefined };
  /** The data's query key, refetched once that sync finishes. */
  queryKey: QueryKey;
  title: string;
  toDatum: (row: T) => PerformanceChartDatum;
  colorBySign?: boolean;
  /** Shown under the chart, e.g. a caveat or a legend. */
  footer?: (rows: T[] | undefined) => ReactNode;
}

/**
 * One tab of the macro indicators' bar charts (country, sector, bond performance, equity risk
 * premium): the last sync time, the chart, and an optional footer. Its data refetches as soon as
 * the background sync that refreshes it finishes.
 */
export default function PerformanceSection<T>({
  useData, useSyncStatus, queryKey, title, toDatum, colorBySign, footer,
}: PerformanceSectionProps<T>) {
  const { t } = useTranslation();
  const { data: rows, isLoading } = useData();
  const { data: syncStatus } = useSyncStatus();

  useSyncStatusInvalidation(syncStatus?.finished_at, [queryKey]);

  return (
    <div>
      {syncStatus && syncStatus.status !== 'never' && (
        <div className="ind-sync-line">
          {t('indicators.lastSync', { time: formatSyncDateTime(syncStatus) })}
        </div>
      )}
      <PerformanceBarChart
        title={title}
        data={rows?.map(toDatum)}
        isLoading={isLoading}
        colorBySign={colorBySign}
      />
      {footer?.(rows)}
    </div>
  );
}

/** The datum of a trailing-performance row: its label, % and index name. */
export const performanceDatum = (row: { label: string; perf_pct: number; index_label: string }): PerformanceChartDatum => ({
  label: row.label, value: row.perf_pct, tooltipLabel: row.index_label,
});
