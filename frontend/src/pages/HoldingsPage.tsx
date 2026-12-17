// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import {
  Card, CardBody,
  PageSection, PageSectionVariants,
  Title,
} from '@patternfly/react-core';
import { formatEUR } from '../utils/format';
import { useCapitalGains, useDashboard, useHoldings } from '../api/queries';
import type { TickerCapitalGains } from '../types';
import { useSyncStatus } from '../hooks/useSyncStatus';
import SyncBadge from '../components/SyncBadge';
import { renderLoadingState, renderErrorState } from '../components/QueryStateGuard';
import { groupAndSort, UNASSIGNED_POOL_KEY } from './holdings/holdings.utils';
import { sumValueEur } from './holdings/poolHoldings.utils';
import HoldingsKpiCards, { HoldingsCashCard } from './holdings/HoldingsKpiCards';
import PoolHoldingsCard from './holdings/PoolHoldingsCard';
import { isCashTicker } from '../utils/transactionConstants';
import './portfolio.css';

export default function HoldingsPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();

  const {
    data: dashboard,
    isLoading: dashLoading,
    isError: dashError,
  } = useDashboard(portfolioId!);

  const {
    data: holdings,
    isLoading: holdingsLoading,
    isError: holdingsError,
  } = useHoldings(portfolioId!);
  const { data: syncStatus } = useSyncStatus();
  const failedTickers = new Set(syncStatus?.failed_tickers ?? []);

  // Capital gains — portfolio-level (no account filter) for PV columns in pool tables
  const { data: capitalGains } = useCapitalGains(portfolioId!);
  const pvMap = new Map<string, TickerCapitalGains>(
    (capitalGains?.tickers ?? []).map((tg) => [tg.ticker, tg])
  );

  const isLoading = dashLoading || holdingsLoading;
  const isError = dashError || holdingsError;

  if (isLoading) return renderLoadingState(t('common.loading'));
  if (isError || !dashboard || !holdings) return renderErrorState(t('error.loadingPositions'));

  // Separate liquidity from investable holdings
  const investableHoldings = holdings.filter((h) => !isCashTicker(h.ticker));
  const groups = groupAndSort(investableHoldings, dashboard.pools);
  const grandTotal = sumValueEur(investableHoldings);

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <div className="pt-header">
        <Title headingLevel="h1" size="xl">{t('holdings.currentHoldings')}</Title>
        <SyncBadge />
      </div>

      {/* Cash holdings — shown separately above pool groups */}
      <HoldingsCashCard liquidityEur={dashboard.liquidity_eur} />

      {/* KPI cards */}
      <HoldingsKpiCards dashboard={dashboard} investedTotal={grandTotal} />

      {/* One section per pool */}
      {groups.map((group) => {
        if (group.holdings.length === 0) return null;

        // Translate the unassigned sentinel key to a UI label
        const displayName = group.poolName === UNASSIGNED_POOL_KEY
          ? t('holdings.unassigned')
          : group.poolName;

        return (
          <PoolHoldingsCard
            key={group.poolName}
            group={group}
            displayName={displayName}
            portfolioId={portfolioId!}
            failedTickers={failedTickers}
            pvMap={pvMap}
          />
        );
      })}

      {/* Grand total footer */}
      <Card>
        <CardBody>
          <div className="pt-grand-total">
            <strong>{t('holdings.totalHoldings')}</strong>
            <span className="pt-grand-total-amount">
              {formatEUR(grandTotal)}
            </span>
          </div>
        </CardBody>
      </Card>
    </PageSection>
  );
}
