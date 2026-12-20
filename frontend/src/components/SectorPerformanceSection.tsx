// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useSectorPerformance } from '../api/queries';
import { qk } from '../api/queryKeys';
import { useSectorPerfSyncStatus } from '../hooks/useMacroSyncStatus';
import PerformanceSection, { performanceDatum } from './PerformanceSection';

/**
 * Sector/commodity performance bar chart tab (trailing 1 year, EUR-adjusted, fixed 4-row
 * universe by default) — full CRUD mirror of MarketPerformanceSection.tsx/
 * country_performance.
 */
export default function SectorPerformanceSection() {
  const { t } = useTranslation();
  return (
    <PerformanceSection
      useData={useSectorPerformance}
      useSyncStatus={useSectorPerfSyncStatus}
      queryKey={qk.sectorPerformance()}
      title={t('sectorPerformance.chartTitle')}
      toDatum={performanceDatum}
    />
  );
}
