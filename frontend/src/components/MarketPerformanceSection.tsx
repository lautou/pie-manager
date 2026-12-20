// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useCountryPerformance } from '../api/queries';
import { qk } from '../api/queryKeys';
import { useCountryPerfSyncStatus } from '../hooks/useMacroSyncStatus';
import PerformanceSection, { performanceDatum } from './PerformanceSection';

/**
 * Country stock-market performance leaderboard tab (Top N, trailing 1 year, EUR-adjusted)
 * — kept on its own tab from GrowthInflationSection.tsx since it's a static ranking, not a
 * region-scoped ratio, and the two shouldn't be visually mixed.
 */
export default function MarketPerformanceSection() {
  const { t } = useTranslation();
  return (
    <PerformanceSection
      useData={useCountryPerformance}
      useSyncStatus={useCountryPerfSyncStatus}
      queryKey={qk.countryPerformance()}
      title={t('marketPerformance.chartTitle')}
      toDatum={performanceDatum}
    />
  );
}
