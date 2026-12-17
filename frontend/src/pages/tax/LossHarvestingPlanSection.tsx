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
import './tax.css';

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
    <div className="tax-mt-1">
      <Title headingLevel="h3" size="md" className="tax-section-title">
        {t('taxation.planTitle')}
      </Title>

      <label className="tax-fractionable">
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
              <Td><span className="tax-loss-cell">{formatEUR(-line.estimated_loss)}</span></Td>
            </Tr>
          ))}
        </Tbody>
      </Table>

      <p className="tax-plan-covered">
        {t('taxation.planCovered', { covered: formatEUR(plan.covered), target: formatEUR(target) })}
      </p>
      {plan.shortfall > 0 && (
        <p className="tax-plan-shortfall">
          {t('taxation.planShortfall', { amount: formatEUR(plan.shortfall) })}
        </p>
      )}

      <ul className="tax-plan-disclaimers">
        <li>{t('taxation.planDisclaimerExecution')}</li>
        <li>{t('taxation.planDisclaimerFees')}</li>
        <li>{t('taxation.planDisclaimerRebalancing')}</li>
      </ul>
    </div>
  );
}
