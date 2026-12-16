// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Title } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { useState } from 'react';
import { formatEUR, formatNumber } from '../../utils/format';
import { computeLossHarvestingPlan } from '../../utils/lossHarvesting';
import type { Broker } from '../../types';
import type { FiscalLossCandidate } from '../../api/queries';
import QuoteCell from './QuoteCell';

const lineKey = (accountId: number, ticker: string) => `${accountId}-${ticker}`;

/** Which candidates to sell, and how much, to realize a loss covering `target`. */
export default function LossHarvestingPlanSection({
  candidates,
  target,
  brokersById,
}: {
  candidates: FiscalLossCandidate[];
  target: number;
  brokersById: Map<number, Broker>;
}) {
  const { t } = useTranslation();
  const [fractionable, setFractionable] = useState(false);

  if (target <= 0 || candidates.length === 0) return null;

  const plan = computeLossHarvestingPlan(candidates, target, fractionable, brokersById);
  const candidatesByKey = new Map(candidates.map((c) => [lineKey(c.account_id, c.ticker), c]));

  return (
    <div style={{ marginTop: '1rem' }}>
      <Title headingLevel="h3" size="md" style={{ marginBottom: '0.4rem' }}>
        {t('taxation.planTitle')}
      </Title>

      <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', marginBottom: '0.5rem' }}>
        <input
          type="checkbox"
          checked={fractionable}
          onChange={(e) => setFractionable(e.target.checked)}
        />
        {t('taxation.planFractionable')}
      </label>

      <Table aria-label={t('taxation.planTitle')} variant="compact">
        <Thead>
          <Tr>
            <Th>{t('capitalGains.ticker')}</Th>
            <Th>{t('capitalGains.productName')}</Th>
            <Th>{t('common.account')}</Th>
            <Th>{t('taxation.planQtyToSell')}</Th>
            <Th>{t('taxation.quoteUsed')}</Th>
            <Th>{t('taxation.planEstimatedLoss')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {plan.lines.map((line) => (
            <Tr key={lineKey(line.account_id, line.ticker)}>
              <Td><strong>{line.ticker}</strong></Td>
              <Td>{line.product_name}</Td>
              <Td>{brokersById.get(line.account_id)?.name ?? line.account_id}</Td>
              <Td>{formatNumber(line.qty, { maximumFractionDigits: 4 })}</Td>
              {/* Every plan line comes from a candidate, so the lookup always hits. */}
              <Td><QuoteCell candidate={candidatesByKey.get(lineKey(line.account_id, line.ticker))!} /></Td>
              <Td><span style={{ color: '#c00', fontWeight: 500 }}>{formatEUR(-line.estimated_loss)}</span></Td>
            </Tr>
          ))}
        </Tbody>
      </Table>

      <p style={{ fontSize: '0.85rem', marginTop: '0.5rem' }}>
        {t('taxation.planCovered', { covered: formatEUR(plan.covered), target: formatEUR(target) })}
      </p>
      {plan.shortfall > 0 && (
        <p style={{ fontSize: '0.85rem', color: '#c00' }}>
          {t('taxation.planShortfall', { amount: formatEUR(plan.shortfall) })}
        </p>
      )}

      <ul style={{ fontSize: '0.78rem', color: '#6A6E73', paddingLeft: '1.1rem', margin: '0.5rem 0 0' }}>
        <li>{t('taxation.planDisclaimerExecution')}</li>
        <li>{t('taxation.planDisclaimerFees')}</li>
        <li>{t('taxation.planDisclaimerRebalancing')}</li>
      </ul>
    </div>
  );
}
