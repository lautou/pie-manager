// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatPct1 } from '../../utils/format';
import { gainPct } from '../../utils/pv';
import { useColumnSort } from '../../hooks/useColumnSort';
import type { TickerCapitalGains } from '../../types';
import { zebraRowStyle } from '../../theme/uiColors';
import PvCell from '../../components/PvCell';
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
          const pvPct = gainPct(t.unrealized_pv, t.cost_basis_eur);
          return (
            <Tr key={t.ticker} style={zebraRowStyle(idx)}>
              <Td><strong>{t.ticker}</strong></Td>
              <Td>{t.product_name}</Td>
              <Td className="pt-cell-subtle">{formatEUR(t.cump)}</Td>
              <Td>{formatEUR(t.current_value_eur)}</Td>
              <Td>{formatEUR(t.cost_basis_eur)}</Td>
              <Td><PvCell val={t.unrealized_pv} className="pt-fw-500" /></Td>
              <Td>
                {pvPct !== null
                  ? <PvCell val={pvPct} format={(v) => formatPct1(v, true)} />
                  : <span className="pt-subtle">—</span>}
              </Td>
              <Td><PvCell val={t.realized_pv_total} className="pt-fw-500" /></Td>
              <Td><PvCell val={netPv} className="pt-fw-500" /></Td>
            </Tr>
          );
        })}
      </Tbody>
    </Table>
  );
}
