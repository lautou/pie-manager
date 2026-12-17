// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { useColumnSort } from '../../hooks/useColumnSort';
import { formatEUR, formatPct2 } from '../../utils/format';
import { pvColor } from '../../utils/pv';
import type { Holding, TickerCapitalGains } from '../../types';
import EtfCompositionModal from '../../components/EtfCompositionModal';
import HoldingRow from './HoldingRow';
import { POS_COL, makeHoldingsCompare, poolPvSubtotals, sumValueEur } from './poolHoldings.utils';

/** Pool PV subtotal row, under the positions of a pool. */
function PoolSubtotalRow({ pvTotal, costTotal }: { pvTotal: number; costTotal: number }) {
  const { t } = useTranslation();
  return (
    <Tr className="pt-subtotal-row">
      <Td colSpan={8}>
        <span className="pt-note">
          {t('holdings.poolSubtotal')}
        </span>
      </Td>
      <Td>
        <span className="pt-fw-600" style={{ color: pvColor(pvTotal) }}>
          {pvTotal > 0 ? '+' : ''}{formatEUR(pvTotal)}
        </span>
      </Td>
      <Td>
        {costTotal !== 0
          ? <span style={{ color: pvColor(pvTotal) }}>
              {formatPct2((pvTotal / costTotal) * 100, true)}
            </span>
          : '—'}
      </Td>
    </Tr>
  );
}

/** Sortable table of one pool's positions, with their unrealized gains. */
export default function PoolHoldingsTable({ holdings, poolName, failedTickers, pvMap }: {
  holdings: Holding[];
  poolName: string;
  failedTickers: Set<string>;
  pvMap: Map<string, TickerCapitalGains>;
}) {
  const { t } = useTranslation();
  const [compositionTicker, setCompositionTicker] = useState<string | null>(null);

  const poolTotal = sumValueEur(holdings);

  // Default sort: by product name (col index 1) ASC — preserves existing behaviour
  const { sorted, sortBy, onSort } = useColumnSort(holdings, makeHoldingsCompare(poolTotal, pvMap), POS_COL.name);

  const { pvTotal, costTotal, hasPvData } = poolPvSubtotals(holdings, pvMap);

  return (
    <>
      <Table aria-label={`${t('holdings.table')} ${poolName}`} variant="compact">
        <Thead>
          <Tr>
            <Th sort={{ sortBy, onSort, columnIndex: POS_COL.ticker }}>{t('common.ticker')}</Th>
            <Th sort={{ sortBy, onSort, columnIndex: POS_COL.name }}>{t('positions.productName')}</Th>
            <Th modifier="nowrap">{t('positions.quantity')}</Th>
            <Th modifier="nowrap">{t('positions.lastPrice')}</Th>
            <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: POS_COL.totalEur }}>{t('positions.valueEur')}</Th>
            <Th modifier="nowrap">{t('positions.valueNative')}</Th>
            <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: POS_COL.pctPool }}>{t('positions.percentPool')}</Th>
            <Th modifier="nowrap">{t('positions.priceSource')}</Th>
            <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: POS_COL.pvLatente }}>{t('positions.unrealizedPV')}</Th>
            <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: POS_COL.pvLatentePct }}>{t('positions.unrealizedPVPct')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {sorted.map((h, idx) => (
            <HoldingRow
              key={h.ticker}
              holding={h}
              index={idx}
              poolTotal={poolTotal}
              isStale={failedTickers.has(h.ticker)}
              pvData={pvMap.get(h.ticker)}
              onTickerClick={setCompositionTicker}
            />
          ))}
          {hasPvData && <PoolSubtotalRow pvTotal={pvTotal} costTotal={costTotal} />}
        </Tbody>
      </Table>
      <EtfCompositionModal ticker={compositionTicker} onClose={() => setCompositionTicker(null)} />
    </>
  );
}
