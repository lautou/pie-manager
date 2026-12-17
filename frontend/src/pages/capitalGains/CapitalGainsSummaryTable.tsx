// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatPct1 } from '../../utils/format';
import { pvColor } from '../../utils/pv';
import { useColumnSort } from '../../hooks/useColumnSort';
import type { TickerCapitalGains } from '../../types';
import { ui } from '../../theme/uiColors';
import PvCell from './PvCell';
import { SUMMARY_COLS, compareTickers, summaryColKey } from './capitalGains.utils';

/** Section A — per-ticker CUMP, value, cost basis and unrealized/realized/net gains. */
export default function CapitalGainsSummaryTable({ tickers }: { tickers: TickerCapitalGains[] }) {
  const { t } = useTranslation();
  const { sorted, sortBy, onSort } = useColumnSort(
    tickers,
    (a, b, index) => compareTickers(a, b, summaryColKey(index)),
    0, // default: Ticker ASC
  );

  const summaryColLabels = [
    t('capitalGains.ticker'),
    t('capitalGains.productName'),
    t('capitalGains.cump'),
    t('capitalGains.currentValue'),
    t('capitalGains.costBasis'),
    t('capitalGains.unrealizedPV'),
    t('capitalGains.unrealizedPVPct'),
    t('capitalGains.realizedPV'),
    t('capitalGains.netPV'),
  ];

  return (
    <Table aria-label={t('capitalGains.summaryByTicker')} variant="compact">
      <Thead>
        <Tr>
          {SUMMARY_COLS.map((col) => (
            <Th key={col.index} modifier="nowrap" sort={{ sortBy, onSort, columnIndex: col.index }}>
              {summaryColLabels[col.index]}
            </Th>
          ))}
        </Tr>
      </Thead>
      <Tbody>
        {sorted.map((t, idx) => {
          const netPv = t.unrealized_pv + t.realized_pv_total;
          const pvPct = t.cost_basis_eur !== 0 ? (t.unrealized_pv / t.cost_basis_eur) * 100 : undefined;
          return (
            <Tr key={t.ticker} style={{ backgroundColor: idx % 2 === 0 ? ui.background.primary : ui.background.secondary }}>
              <Td><strong>{t.ticker}</strong></Td>
              <Td>{t.product_name}</Td>
              <Td className="pt-cell-subtle">{formatEUR(t.cump)}</Td>
              <Td>{formatEUR(t.current_value_eur)}</Td>
              <Td>{formatEUR(t.cost_basis_eur)}</Td>
              <Td><PvCell val={t.unrealized_pv} /></Td>
              <Td>
                {pvPct !== undefined
                  ? <span style={{ color: pvColor(pvPct) }}>{formatPct1(pvPct, true)}</span>
                  : <span className="pt-subtle">—</span>}
              </Td>
              <Td><PvCell val={t.realized_pv_total} /></Td>
              <Td><PvCell val={netPv} /></Td>
            </Tr>
          );
        })}
      </Tbody>
    </Table>
  );
}
