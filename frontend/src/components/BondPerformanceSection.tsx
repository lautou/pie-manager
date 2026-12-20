// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useBondPerformance } from '../api/queries';
import { qk } from '../api/queryKeys';
import { useBondPerfSyncStatus } from '../hooks/useMacroSyncStatus';
import PerformanceSection, { performanceDatum } from './PerformanceSection';

// Countries whose bond-market ticker doesn't track a pure single-country sovereign product
// (see the zz99aa00bb11 migration's own docstring for the full research trail) — flagged
// rather than excluded, since a directionally-informative bar still beats no bar at all.
const CAVEAT_CODES = new Set(['se', 'mx']);

/**
 * Sovereign bond market performance bar chart tab (trailing 1 year, EUR-adjusted) — full CRUD
 * mirror of SectorPerformanceSection.tsx/sector_performance, with a caveat under the chart.
 */
export default function BondPerformanceSection() {
  const { t } = useTranslation();
  return (
    <PerformanceSection
      useData={useBondPerformance}
      useSyncStatus={useBondPerfSyncStatus}
      queryKey={qk.bondPerformance()}
      title={t('bondPerformance.chartTitle')}
      toDatum={performanceDatum}
      footer={(rows) => {
        const caveatCountries = rows?.filter((c) => CAVEAT_CODES.has(c.code)) ?? [];
        return caveatCountries.length > 0 && (
          <p className="ind-bond-caveat">
            {t('bondPerformance.caveatNote', {
              countries: caveatCountries.map((c) => c.label).join(', '),
            })}
          </p>
        );
      }}
    />
  );
}
