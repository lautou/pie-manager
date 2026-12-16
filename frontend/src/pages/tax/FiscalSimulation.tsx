// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Title } from '@patternfly/react-core';
import { formatEUR } from '../../utils/format';
import type { Broker } from '../../types';
import type { FiscalPvDetail, FiscalLossCandidate } from '../../api/queries';
import CtoDisclaimer from './CtoDisclaimer';
import LossHarvestingSection from './LossHarvestingSection';
import LossHarvestingPlanSection from './LossHarvestingPlanSection';
import RealizedDisposalsDetail from './RealizedDisposalsDetail';
import { currentYear, summarizeDisposals } from './tax.utils';

const LINE_STYLE: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', maxWidth: 420 };

const signed = (amount: number) => `${amount >= 0 ? '+' : ''}${formatEUR(amount)}`;
const signColor = (amount: number) => (amount >= 0 ? '#137333' : '#c00');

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
    <div
      style={{
        marginTop: '1.5rem',
        padding: '1rem',
        background: '#f0f7ff',
        borderRadius: 6,
        border: '1px solid #b3d4ff',
      }}
    >
      <Title headingLevel="h2" size="md" style={{ marginBottom: '0.75rem' }}>
        {t('taxation.fiscalSimulation', { year: currentYear() })}
      </Title>
      <div style={{ display: 'grid', gap: '0.4rem', fontSize: '0.95rem' }}>
        <div style={LINE_STYLE}>
          <span>{t('taxation.activeDeclaredTotal')}</span>
          <strong style={{ color: '#c00' }}>{formatEUR(totalRemaining)}</strong>
        </div>
        <div style={LINE_STYLE}>
          <span>{t('taxation.netRealizedGains', { year: currentYear() })}</span>
          <strong style={{ color: signColor(pvNetCurrentYear) }}>
            {signed(pvNetCurrentYear)}
          </strong>
        </div>
        {pvDetails.length > 0 && (
          <div style={{ ...LINE_STYLE, fontSize: '0.82rem', color: '#6A6E73' }}>
            <span>
              {t('taxation.grossGains')}:{' '}
              <strong style={{ color: '#137333' }}>+{formatEUR(grossGains)}</strong>
            </span>
            <span>
              {t('taxation.grossLosses')}:{' '}
              <strong style={{ color: '#c00' }}>{formatEUR(grossLosses)}</strong>
            </span>
          </div>
        )}
        <div style={{
          ...LINE_STYLE,
          borderTop: '1px solid #b3d4ff', paddingTop: '0.4rem', marginTop: '0.2rem',
        }}>
          <strong>{t('taxation.remainingLossStock')}</strong>
          <strong style={{ color: signColor(stockAjuste), fontSize: '1.05rem' }}>
            {signed(stockAjuste)}
          </strong>
        </div>
      </div>
      {stockAjuste >= 0 ? (
        <div style={{ marginTop: '0.75rem', padding: '0.5rem', background: '#fff3cd', borderRadius: 4, fontSize: '0.85rem', color: '#856404' }}>
          {t('taxation.taxableGainsAlert', { amount: formatEUR(stockAjuste), year: currentYear() })}
        </div>
      ) : (
        <div style={{ marginTop: '0.75rem', padding: '0.5rem', background: '#d4edda', borderRadius: 4, fontSize: '0.85rem', color: '#155724' }}>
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
