// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Title } from '@patternfly/react-core';
import { formatEUR } from '../../utils/format';
import PvCell from '../../components/PvCell';
import type { Broker } from '../../types';
import type { FiscalPvDetail, FiscalLossCandidate } from '../../api/queries';
import CtoDisclaimer from './CtoDisclaimer';
import LossHarvestingSection from './LossHarvestingSection';
import LossHarvestingPlanSection from './LossHarvestingPlanSection';
import RealizedDisposalsDetail from './RealizedDisposalsDetail';
import { currentYear, summarizeDisposals } from './tax.utils';
import './tax.css';

/** Current-year simulation: loss backlog + net realized gains (CTO), and what to do about it. */
export default function FiscalSimulation({
  totalRemaining,
  pvNetCurrentYear,
  pvDetails,
  lossCandidates,
  brokers,
}: {
  totalRemaining: number;
  pvNetCurrentYear: number;
  /** Per-disposal breakdown behind the net figure (already sorted by date desc by the API). */
  pvDetails: FiscalPvDetail[];
  /** Already sorted worst-first by the API. */
  lossCandidates: FiscalLossCandidate[];
  brokers: Broker[];
}) {
  const { t } = useTranslation();
  const stockAjuste = totalRemaining + pvNetCurrentYear;
  const { grossGains, grossLosses, gains, losses } = summarizeDisposals(pvDetails);
  // Only CTO-flagged brokers count toward realized gains (fiscal.py filters on is_cto).
  const ctoBrokerNames = brokers.filter((b) => b.is_cto).map((b) => b.name);
  const brokersById = new Map(brokers.map((b) => [b.id, b]));

  return (
    <div className="tax-simulation">
      <Title headingLevel="h2" size="md" className="tax-simulation-title">
        {t('taxation.fiscalSimulation', { year: currentYear() })}
      </Title>
      <div className="tax-simulation-lines">
        <div className="tax-line">
          <span>{t('taxation.activeDeclaredTotal')}</span>
          <strong className="tax-danger">{formatEUR(totalRemaining)}</strong>
        </div>
        <div className="tax-line">
          <span>{t('taxation.netRealizedGains', { year: currentYear() })}</span>
          <PvCell val={pvNetCurrentYear} as="strong" />
        </div>
        {pvDetails.length > 0 && (
          <div className="tax-line tax-line--gross">
            <span>
              {t('taxation.grossGains')}:{' '}
              <strong className="tax-success">+{formatEUR(grossGains)}</strong>
            </span>
            <span>
              {t('taxation.grossLosses')}:{' '}
              <strong className="tax-danger">{formatEUR(grossLosses)}</strong>
            </span>
          </div>
        )}
        <div className="tax-line tax-line--stock">
          <strong>{t('taxation.remainingLossStock')}</strong>
          <PvCell val={stockAjuste} as="strong" className="tax-stock-amount" />
        </div>
      </div>
      {stockAjuste >= 0 ? (
        <div className="tax-alert tax-alert--taxable">
          {t('taxation.taxableGainsAlert', { amount: formatEUR(stockAjuste), year: currentYear() })}
        </div>
      ) : (
        <div className="tax-alert tax-alert--loss-stock">
          {t('taxation.lossStockAvailableAlert', { amount: formatEUR(Math.abs(stockAjuste)), year: currentYear() })}
        </div>
      )}
      <CtoDisclaimer ctoBrokerNames={ctoBrokerNames} />

      <LossHarvestingSection candidates={lossCandidates} brokersById={brokersById} />
      <LossHarvestingPlanSection candidates={lossCandidates} target={stockAjuste} brokersById={brokersById} />

      {pvDetails.length > 0 && <RealizedDisposalsDetail gains={gains} losses={losses} />}
    </div>
  );
}
