// SPDX-License-Identifier: AGPL-3.0-or-later
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Title,
} from '@patternfly/react-core';
import { renderLoadingState, renderErrorState } from '../components/QueryStateGuard';
import { useCapitalGains } from '../api/queries';
import { summarizeCapitalGains } from './capitalGains/capitalGains.utils';
import CapitalGainsKpiCards from './capitalGains/CapitalGainsKpiCards';
import CapitalGainsSummaryTable from './capitalGains/CapitalGainsSummaryTable';
import DisposalHistoryTable from './capitalGains/DisposalHistoryTable';
import './portfolio.css';

// ── Main page ─────────────────────────────────────────────────────────────────

export default function CapitalGainsPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const { data, isLoading, isError } = useCapitalGains(portfolioId!);

  if (isLoading) return renderLoadingState(t('common.loading'));

  if (isError || !data) return renderErrorState(t('error.loadingCapitalGains'));

  const { visibleTickers, allEvents, earliestEventDate, totalCost } = summarizeCapitalGains(data);

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Title headingLevel="h1" size="xl" className="pt-mb-15">
        {t('capitalGains.title')}
      </Title>

      {/* Section B — KPI cards (above table for quick overview) */}
      <CapitalGainsKpiCards
        totalUnrealized={data.total_unrealized_pv}
        totalRealized={data.total_realized_pv}
        totalCost={totalCost}
        earliestEventDate={earliestEventDate}
      />

      {/* Section A — Summary table */}
      <Card className="pt-mb-15">
        <CardTitle>{t('capitalGains.summaryByTicker')}</CardTitle>
        <CardBody>
          {visibleTickers.length === 0 ? (
            <div className="pt-empty">
              {t('capitalGains.noPositionsOrDisposals')}
            </div>
          ) : (
            <CapitalGainsSummaryTable tickers={visibleTickers} />
          )}
        </CardBody>
      </Card>

      {/* Section C — Historique des cessions */}
      <Card>
        <CardTitle>{t('capitalGains.historyTitle')}</CardTitle>
        <CardBody>
          <DisposalHistoryTable events={allEvents} />
        </CardBody>
      </Card>
    </PageSection>
  );
}
