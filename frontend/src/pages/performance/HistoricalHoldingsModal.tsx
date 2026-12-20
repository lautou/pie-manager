// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import {
  Badge, Content, Modal, ModalBody, ModalHeader, ModalVariant, Spinner,
} from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import type { DailySnapshot, Holding } from '../../types';
import { formatDate, formatEUR, formatNumber, formatPct1, formatUnitPrice } from '../../utils/format';
import TickerLink from '../../components/TickerLink';
import { groupHoldingsByPool, sumValueEur } from './performance.utils';

/** One pool's holdings at the snapshot date: a header with its total and share, then a table. */
function PoolHoldingsGroup({ poolName, poolHoldings, snapshotTotal, onTickerClick }: {
  poolName: string;
  poolHoldings: Holding[];
  snapshotTotal: number;
  onTickerClick: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  const poolTotal = sumValueEur(poolHoldings);
  return (
    <div className="chart-pool-group">
      <div className="chart-pool-header">
        <strong>{poolName}</strong>
        <Badge>{formatEUR(poolTotal)}</Badge>
        <span className="chart-pool-pct">
          {snapshotTotal > 0 ? formatPct1(poolTotal / snapshotTotal * 100) : ''}
        </span>
      </div>
      <Table variant="compact" aria-label={poolName}>
        <Thead><Tr><Th>{t('common.ticker')}</Th><Th>{t('common.quantity')}</Th><Th>{t('common.price')}</Th><Th>{t('positions.valueEur')}</Th></Tr></Thead>
        <Tbody>
          {poolHoldings.sort((a, b) => b.value_eur - a.value_eur).map((h) => (
            <Tr key={h.ticker}>
              <Td><strong><TickerLink ticker={h.ticker} instrumentType={h.instrument_type} onClick={onTickerClick} /></strong></Td>
              <Td>{formatNumber(h.quantity, { maximumFractionDigits: 4 })}</Td>
              <Td>{formatUnitPrice(h.last_price, h.currency || 'EUR')}</Td>
              <Td>{formatEUR(h.value_eur)}</Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </div>
  );
}

/** The holdings held at a clicked daily snapshot, grouped by pool. */
export default function HistoricalHoldingsModal({ snapshot, holdings, loading, onClose, onTickerClick }: {
  snapshot: DailySnapshot;
  holdings: Holding[] | undefined;
  loading: boolean;
  onClose: () => void;
  onTickerClick: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      variant={ModalVariant.large}
      isOpen
      onClose={onClose}
    >
      <ModalHeader title={`${t('holdings.currentHoldings')} ${formatDate(snapshot.date)} — ${t('common.total')} ${formatEUR(snapshot.total_eur)}`} />
      <ModalBody>
      {loading ? (
        <div className="chart-modal-spinner"><Spinner size="lg" /></div>
      ) : !holdings || holdings.length === 0 ? (
        <Content><Content component="p">{t('performance.noHoldingsAtDate')}</Content></Content>
      ) : (
        <div>
          {groupHoldingsByPool(holdings, t('holdings.unassigned')).map(([poolName, poolHoldings]) => (
            <PoolHoldingsGroup
              key={poolName}
              poolName={poolName}
              poolHoldings={poolHoldings}
              snapshotTotal={snapshot.total_eur}
              onTickerClick={onTickerClick}
            />
          ))}
        </div>
      )}
      </ModalBody>
    </Modal>
  );
}
