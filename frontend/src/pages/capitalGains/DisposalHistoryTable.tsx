// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatDate, formatNumber } from '../../utils/format';
import { useColumnSort } from '../../hooks/useColumnSort';
import type { CapitalGainsEvent } from '../../types';
import { ui } from '../../theme/uiColors';
import PvCell from './PvCell';
import { EVENT_COLS, compareEvents, type EventSortCol } from './capitalGains.utils';

/** Section C — every disposal, newest first by default. */
export default function DisposalHistoryTable({ events }: { events: CapitalGainsEvent[] }) {
  const { t } = useTranslation();

  // The table only passes the indexes of EVENT_COLS.
  const colKey = (index: number): EventSortCol => EVENT_COLS[index].key;

  const { sorted, sortBy, onSort } = useColumnSort(
    events,
    (a, b, index) => compareEvents(a, b, colKey(index)),
    0, // default: date
    'desc',
  );

  const eventColLabels = [
    t('capitalGains.eventDate'),
    t('capitalGains.ticker'),
    t('capitalGains.productNameHistory'),
    t('capitalGains.eventQtySold'),
    t('capitalGains.eventCumpAtSell'),
    t('capitalGains.eventSellPrice'),
    t('capitalGains.realizedPV'),
  ];

  if (events.length === 0) {
    return (
      <div className="pt-empty">
        {t('capitalGains.noDisposals')}
      </div>
    );
  }

  return (
    <Table aria-label={t('capitalGains.historyTitle')} variant="compact">
      <Thead>
        <Tr>
          {EVENT_COLS.map((_col, idx) => (
            <Th key={idx} modifier="nowrap" sort={{ sortBy, onSort, columnIndex: idx }}>
              {eventColLabels[idx]}
            </Th>
          ))}
        </Tr>
      </Thead>
      <Tbody>
        {sorted.map((ev, idx) => (
          <Tr key={`${ev.date}-${ev.ticker}-${idx}`} style={{ backgroundColor: idx % 2 === 0 ? ui.background.primary : ui.background.secondary }}>
            <Td>{formatDate(ev.date)}</Td>
            <Td><strong>{ev.ticker}</strong></Td>
            <Td>{ev.product_name}</Td>
            <Td>
              {formatNumber(ev.qty_sold, { maximumFractionDigits: 4 })}
            </Td>
            <Td className="pt-cell-subtle">{formatEUR(ev.cump_at_sell)}</Td>
            <Td>{formatEUR(ev.sell_price_eur)}</Td>
            <Td><PvCell val={ev.realized_pv} /></Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
