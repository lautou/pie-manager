// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Configuration générale — paramètres globaux indépendants du portefeuille.
 * Each card's content lives in its own component under ./globalConfig/.
 */
import { useTranslation } from 'react-i18next';
import { PageSection, PageSectionVariants } from '@patternfly/react-core';
import { useSystemSetting } from '../api/queries';
import SettingField from '../components/SettingField';
import CommissionManager from './globalConfig/CommissionManager';
import ConfigSectionCard from './globalConfig/ConfigSectionCard';
import ProductManager from './globalConfig/ProductManager';
import TtfRateCard from './globalConfig/TtfRateCard';
import {
  BondCountryManager, EquityPremiumManager, MarketCountryManager, RegionManager, SectorManager,
} from './globalConfig/UniverseManagers';

export default function GlobalConfigPage() {
  const { t } = useTranslation();
  const { data: topNSetting } = useSystemSetting('country_perf.top_n');
  const topN = topNSetting?.value ?? '15';

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>

      {/* ── TTF Rate ── */}
      <TtfRateCard />

      {/* ── Brokers + Commissions (tableau unifié) ── */}
      <ConfigSectionCard title={<>🏦 {t('brokers.title')}</>} description={t('brokers.sectionDescription')}>
        <CommissionManager />
      </ConfigSectionCard>

      {/* ── Produits et frais financiers ── */}
      <ConfigSectionCard title={<>📦 {t('configGenerale.productsCard.title')}</>} description={t('configGenerale.productsCard.description')}>
        <ProductManager />
      </ConfigSectionCard>

      {/* ── Indicateurs macro (régions + tickers communs) ── */}
      <ConfigSectionCard title={t('indicators.macroSectionTitle')} description={t('indicators.macroSectionDescription')}>
        <RegionManager />
        <div style={{ fontWeight: 600, margin: '1.25rem 0 0.5rem' }}>{t('indicators.sharedTickersLabel')}</div>
        <SettingField settingKey="macro.ticker.oil" label={t('indicators.tickerOil')} defaultValue="CL=F" />
        <SettingField settingKey="macro.ticker.oil.label" label={t('indicators.tickerOilLabel')} defaultValue={t('configGenerale.defaults.oilLabel')} />
        <SettingField settingKey="macro.ticker.gold" label={t('indicators.tickerGold')} defaultValue="GC=F" />
        <SettingField settingKey="macro.ticker.gold.label" label={t('indicators.tickerGoldLabel')} defaultValue={t('configGenerale.defaults.goldLabel')} />
        <SettingField settingKey="macro.ma_years" label={t('indicators.maYearsLabel')} defaultValue="7" type="number" />
        <div style={{ fontSize: '0.78rem', color: '#6A6E73', marginTop: '0.5rem' }}>
          {t('indicators.settingsHint')}
        </div>
      </ConfigSectionCard>

      {/* ── Rééquilibrage — seuils de tolérance ── */}
      <ConfigSectionCard title={t('rebalancing.toleranceSectionTitle')} description={t('rebalancing.toleranceSectionDescription')}>
        <SettingField settingKey="rebalancing.tolerance_ok_pct" label={t('rebalancing.toleranceOkLabel')} defaultValue="1" type="number" />
        <SettingField settingKey="rebalancing.tolerance_warning_pct" label={t('rebalancing.toleranceWarningLabel')} defaultValue="2" type="number" />
      </ConfigSectionCard>

      {/* ── Performance des actions (univers de pays) ── */}
      <ConfigSectionCard title={t('marketPerformance.sectionTitle')} description={t('marketPerformance.sectionDescription', { topN })}>
        <MarketCountryManager />
        <div style={{ marginTop: '1.25rem' }}>
          <SettingField settingKey="country_perf.top_n" label={t('marketPerformance.topNLabel')} defaultValue="15" type="number" />
        </div>
      </ConfigSectionCard>

      {/* ── Performance des classes d'actifs (univers de classes d'actifs) — pas de Top N ── */}
      <ConfigSectionCard title={t('sectorPerformance.sectionTitle')} description={t('sectorPerformance.sectionDescription')}>
        <SectorManager />
      </ConfigSectionCard>

      {/* ── Premium action (univers de pays pour la prime de risque des actions) ── */}
      <ConfigSectionCard title={t('equityPremium.sectionTitle')} description={t('equityPremium.sectionDescription')}>
        <EquityPremiumManager />
      </ConfigSectionCard>

      {/* ── Performance obligataire (univers de pays pour la performance des marchés obligataires) — pas de Top N ── */}
      <ConfigSectionCard title={t('bondPerformance.sectionTitle')} description={t('bondPerformance.sectionDescription')}>
        <BondCountryManager />
      </ConfigSectionCard>
    </PageSection>
  );
}
