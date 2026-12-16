// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import {
	Grid,
	GridItem,
	PageSection,
	PageSectionVariants,
	Content,
	ContentVariants,
	Title
} from '@patternfly/react-core';
import { INSTRUMENT_TYPE_GOLD } from '../utils/productConstants';
import { renderLoadingState, renderErrorState } from '../components/QueryStateGuard';
import { useCapitalGains, useDashboard, useHoldings, useProducts } from '../api/queries';
import SyncBadge from '../components/SyncBadge';
import EtfCompositionModal from '../components/EtfCompositionModal';
import { buildTreemapData, isActivePool } from './dashboard/dashboard.utils';
import StalePriceWarning from './dashboard/StalePriceWarning';
import DashboardOnboarding from './dashboard/DashboardOnboarding';
import { CapitalGainsKpiCards, DashboardKpiCards } from './dashboard/DashboardKpiCards';
import { AssetTreemapCard, StrategyDonutCard } from './dashboard/AllocationCharts';
import PoolTable from './dashboard/PoolTable';
import PoolPositionsModal from './dashboard/PoolPositionsModal';
import TickerDetailModal from './dashboard/TickerDetailModal';

export default function DashboardPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const { data: dashboard, isLoading, isError } = useDashboard(portfolioId!);
  const { data: holdings } = useHoldings(portfolioId!);
  const { data: products } = useProducts();
  const { data: capitalGains, isLoading: cgLoading } = useCapitalGains(portfolioId!);
  const [selectedPool, setSelectedPool] = useState<string | null>(null);
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [compositionTicker, setCompositionTicker] = useState<string | null>(null);

  // Scope to this portfolio's actual holdings (issue #75) — the global product catalog has
  // exactly one OR.PHYSIQUE row shared across every portfolio, so filtering it alone showed
  // the stale-price banner for every portfolio regardless of whether it ever held physical gold.
  const heldTickers = new Set((holdings ?? []).map((h) => h.ticker));
  const manuelProducts = (products ?? []).filter(
    (p) => p.instrument_type === INSTRUMENT_TYPE_GOLD && heldTickers.has(p.ticker),
  );

  if (isLoading) return renderLoadingState(t('common.loading'));

  if (isError) return renderErrorState(t('error.loadingDashboard'));

  if (!dashboard || dashboard.pools.length === 0) {
    return <DashboardOnboarding portfolioId={portfolioId} />;
  }

  const activePools = dashboard.pools.filter(isActivePool);
  /* v8 ignore next -- @preserve */
  const treemapData = buildTreemapData(activePools, holdings ?? [], dashboard.invested_eur);

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.5rem' }}>
        <Title headingLevel="h1" size="xl">{t('dashboard.title')}</Title>
        <SyncBadge />
      </div>
      {manuelProducts.length > 0 && <StalePriceWarning manuelProducts={manuelProducts} />}
      {dashboard.last_updated && (
        <Content style={{ marginBottom: '1rem' }}>
          <Content component={ContentVariants.small}>
            {t('dashboard.snapshotDate', { date: dashboard.last_updated })}
          </Content>
        </Content>
      )}

      {/* ── Row 1 : KPI cards ── */}
      <DashboardKpiCards dashboard={dashboard} />

      {/* ── Row 1b : PV KPI cards ── */}
      <CapitalGainsKpiCards isLoading={cgLoading} capitalGains={capitalGains} />

      {/* ── Row 2 : Donut + Treemap ── */}
      <Grid hasGutter style={{ marginBottom: '1.5rem' }}>
        <GridItem span={4}>
          <StrategyDonutCard activePools={activePools} onSelectPool={setSelectedPool} />
        </GridItem>
        <GridItem span={8}>
          <AssetTreemapCard treemapData={treemapData} onSelectTicker={setSelectedTicker} />
        </GridItem>
      </Grid>

      {/* ── Row 3 : Table pools ── */}
      <PoolTable pools={dashboard.pools} onSelectPool={setSelectedPool} />

      {selectedPool && (
        <PoolPositionsModal
          poolName={selectedPool}
          holdings={holdings}
          pools={dashboard.pools}
          onClose={() => setSelectedPool(null)}
          onOpenComposition={setCompositionTicker}
        />
      )}
      {selectedTicker && (
        <TickerDetailModal
          ticker={selectedTicker}
          holdings={holdings}
          dashboard={dashboard}
          capitalGains={capitalGains}
          onClose={() => setSelectedTicker(null)}
          onOpenComposition={setCompositionTicker}
        />
      )}
      <EtfCompositionModal ticker={compositionTicker} onClose={() => setCompositionTicker(null)} />
    </PageSection>
  );
}
