// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Title } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatNumber } from '../../utils/format';
import type { Broker } from '../../types';
import type { FiscalLossCandidate } from '../../api/queries';
import QuoteCell from './QuoteCell';

/** Currently-held CTO positions at an unrealized loss: year-end tax-loss harvesting candidates. */
export default function LossHarvestingSection({
  candidates,
  brokersById,
}: {
  candidates: FiscalLossCandidate[];
  brokersById: Map<number, Broker>;
}) {
  const { t } = useTranslation();
  return (
    <div style={{ marginTop: '1rem' }}>
      <Title headingLevel="h3" size="md" style={{ marginBottom: '0.4rem' }}>
        {t('taxation.lossHarvestingTitle')}
      </Title>
      {candidates.length === 0 ? (
        <p style={{ fontSize: '0.85rem', color: '#6A6E73', margin: 0 }}>
          {t('taxation.lossHarvestingEmpty')}
        </p>
      ) : (
        <Table aria-label={t('taxation.lossHarvestingTitle')} variant="compact">
          <Thead>
            <Tr>
              <Th>{t('capitalGains.ticker')}</Th>
              <Th>{t('capitalGains.productName')}</Th>
              <Th>{t('common.account')}</Th>
              <Th>{t('taxation.qtyHeld')}</Th>
              <Th>{t('capitalGains.cump')}</Th>
              <Th>{t('taxation.quoteUsed')}</Th>
              <Th>{t('capitalGains.currentValue')}</Th>
              <Th>{t('capitalGains.unrealizedPV')}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {candidates.map((c) => (
              <Tr key={`${c.account_id}-${c.ticker}`}>
                <Td><strong>{c.ticker}</strong></Td>
                <Td>{c.product_name}</Td>
                <Td>{brokersById.get(c.account_id)?.name ?? c.account_id}</Td>
                <Td>{formatNumber(c.qty_held, { maximumFractionDigits: 4 })}</Td>
                <Td>{formatEUR(c.cump)}</Td>
                <Td><QuoteCell candidate={c} /></Td>
                <Td>{formatEUR(c.current_value_eur)}</Td>
                {/* Always a loss — the API only ever returns candidates with unrealized_pv < 0 */}
                <Td><span style={{ color: '#c00', fontWeight: 500 }}>{formatEUR(c.unrealized_pv)}</span></Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
    </div>
  );
}
