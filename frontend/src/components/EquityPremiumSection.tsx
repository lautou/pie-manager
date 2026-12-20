// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useEquityPremium } from '../api/queries';
import { qk } from '../api/queryKeys';
import { useEquityPremiumSyncStatus } from '../hooks/useMacroSyncStatus';
import PerformanceSection from './PerformanceSection';

/**
 * Equity risk premium bar chart tab (Fed Model/Damodaran: earnings yield minus the 10-year
 * government bond yield, one bar per country) — a point-in-time snapshot, not a
 * trailing-window return like MarketPerformanceSection.tsx/SectorPerformanceSection.tsx, but
 * the same PerformanceSection, with colorBySign for the green/red convention.
 */
export default function EquityPremiumSection() {
  const { t } = useTranslation();
  return (
    <PerformanceSection
      useData={useEquityPremium}
      useSyncStatus={useEquityPremiumSyncStatus}
      queryKey={qk.equityPremium()}
      title={t('equityPremium.chartTitle')}
      toDatum={(p) => ({
        label: p.label,
        value: p.premium_pct,
        tooltipLabel: `${p.equity_label} (${p.equity_yield_pct.toFixed(1)}%) vs ${p.bond_label} (${p.bond_yield_pct.toFixed(1)}%)`,
      })}
      colorBySign
      footer={() => (
        <p className="ind-premium-note">
          {t('equityPremium.legend')}
        </p>
      )}
    />
  );
}
