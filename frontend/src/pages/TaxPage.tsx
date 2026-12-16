// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * TaxPage — Moins-values reportables (tax carry-forward tracker) and the current-year
 * fiscal simulation. Business rules (expiry, active totals) live in tax/tax.utils.ts.
 */
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, PageSection, Spinner, Title } from '@patternfly/react-core';
import {
  useFiscalCarryForwards,
  useFiscalCurrentYearPv,
  useBrokers,
} from '../api/queries';
import CarryForwardTable from './tax/CarryForwardTable';
import CarryForwardTotals from './tax/CarryForwardTotals';
import FiscalSimulation from './tax/FiscalSimulation';
import { activeCarryForwardTotal } from './tax/tax.utils';

export default function TaxPage() {
  const { t } = useTranslation();
  const { portfolioId: portfolioIdStr } = useParams<{ portfolioId: string }>();
  const portfolioId = Number(portfolioIdStr);

  const { data: entries = [], isLoading, isError } = useFiscalCarryForwards(portfolioIdStr);
  const { data: currentYearPv } = useFiscalCurrentYearPv(portfolioIdStr);
  const { data: brokers = [] } = useBrokers(portfolioId);

  // Totals: only ACTIVE (non-expired) rows
  const totalDeclared = activeCarryForwardTotal(entries);
  const totalRemaining = totalDeclared;

  // Fiscal simulation: MV backlog + current year net PV (CTO, excl. JPYEUR=X)
  const pvNetCurrentYear = currentYearPv?.net_realized_pv ?? null;
  const pvDetails = currentYearPv?.details ?? [];
  const lossCandidates = currentYearPv?.loss_harvesting_candidates ?? [];

  if (isLoading) {
    return (
      <PageSection hasBodyWrapper={false}>
        <Spinner aria-label={t('taxation.loading')} />
      </PageSection>
    );
  }

  if (isError) {
    return (
      <PageSection hasBodyWrapper={false}>
        <Alert variant="danger" title={t('taxation.loadError')} />
      </PageSection>
    );
  }

  return (
    <PageSection hasBodyWrapper={false}>
      <Title headingLevel="h1" size="xl" style={{ marginBottom: '1rem' }}>
        {t('taxation.title')}
      </Title>

      <p style={{ marginBottom: '1rem', color: '#555' }}>
        {t('taxation.trackingInfo')}
      </p>

      <CarryForwardTable entries={entries} portfolioId={portfolioId} />

      <CarryForwardTotals totalDeclared={totalDeclared} totalRemaining={totalRemaining} />

      {/* Simulation fiscale année en cours */}
      {pvNetCurrentYear !== null && (
        <FiscalSimulation
          totalRemaining={totalRemaining}
          pvNetCurrentYear={pvNetCurrentYear}
          pvDetails={pvDetails}
          lossCandidates={lossCandidates}
          brokers={brokers}
        />
      )}
    </PageSection>
  );
}
