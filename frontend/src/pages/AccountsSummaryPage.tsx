// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import {
  Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Title,
} from '@patternfly/react-core';
import { useAccountsSummary } from '../api/queries';
import { useSortState, applyColumnSort } from '../hooks/useColumnSort';
import SyncBadge from '../components/SyncBadge';
import { renderLoadingState, renderErrorState } from '../components/QueryStateGuard';
import { ACC_COL, SUMM_COL, accountsTotals, makeSummaryCompare } from './accounts/accounts.utils';
import AccountsKpiCards from './accounts/AccountsKpiCards';
import AccountsSummaryTable from './accounts/AccountsSummaryTable';
import AccountDetailCard from './accounts/AccountDetailCard';
import './portfolio.css';

export default function AccountsSummaryPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const { data: summaries, isLoading, isError } = useAccountsSummary(portfolioId!);

  // Summary table sort state
  const { sortCol: summSortCol, sortDir: summSortDir, sortBy: summSortBy, onSort: onSummSort } =
    useSortState(SUMM_COL.name);

  // Per-account detail table sort state (shared — same columns for all accounts)
  const { sortCol: accSortCol, sortDir: accSortDir, sortBy: accSortBy, onSort: onAccSort } =
    useSortState(ACC_COL.ticker);

  if (isLoading) return renderLoadingState(t('common.loading'));
  if (isError || !summaries) return renderErrorState(t('accountsSummary.loadError'));

  const { grandTotalCash, grandTotalPositions, grandTotal } = accountsTotals(summaries);

  // Sort summaries for the summary table
  const sortedSummaries = applyColumnSort(summaries, makeSummaryCompare(grandTotal), summSortCol, summSortDir);

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <div className="pt-header">
        <Title headingLevel="h1" size="xl">{t('accountsSummary.pageTitle')}</Title>
        <SyncBadge />
      </div>

      {/* ── KPI globaux ── */}
      <AccountsKpiCards grandTotal={grandTotal} grandTotalCash={grandTotalCash} grandTotalPositions={grandTotalPositions} />

      {/* ── Tableau récapitulatif ── */}
      <Card className="pt-mb-15">
        <CardTitle>{t('accountsSummary.summaryByAccount')}</CardTitle>
        <CardBody>
          <AccountsSummaryTable accounts={sortedSummaries} grandTotal={grandTotal} sortBy={summSortBy} onSort={onSummSort} />
        </CardBody>
      </Card>

      {/* ── Détail par compte — CUMP calculé par compte via useCapitalGains(portfolioId, account.id) ── */}
      {summaries.map((account) => (
        <AccountDetailCard
          key={account.id}
          account={account}
          portfolioId={portfolioId!}
          accSortCol={accSortCol}
          accSortDir={accSortDir}
          accSortBy={accSortBy}
          onAccSort={onAccSort}
        />
      ))}
    </PageSection>
  );
}
