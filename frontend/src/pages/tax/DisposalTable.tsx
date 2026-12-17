// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatDate, formatUnitPrice, formatNumber } from '../../utils/format';
import type { FiscalPvDetail } from '../../api/queries';
import { ui } from '../../theme/uiColors';
import './tax.css';

/** One row per disposal of the current year behind the net realized figure. */
export default function DisposalTable({ rows }: { rows: FiscalPvDetail[] }) {
  const { t } = useTranslation();
  return (
    <Table aria-label={t('taxation.disposalsDetail')} variant="compact" className="tax-mt-half">
      <Thead>
        <Tr>
          <Th>{t('capitalGains.eventDate')}</Th>
          <Th>{t('capitalGains.ticker')}</Th>
          <Th>{t('capitalGains.productNameHistory')}</Th>
          <Th>{t('capitalGains.eventQtySold')}</Th>
          <Th>{t('capitalGains.eventSellPrice')}</Th>
          <Th>{t('capitalGains.realizedPV')}</Th>
        </Tr>
      </Thead>
      <Tbody>
        {rows.map((d, idx) => (
          <Tr key={`${d.date}-${d.ticker}-${idx}`}>
            <Td>{formatDate(d.date)}</Td>
            <Td><strong>{d.ticker}</strong></Td>
            <Td>{d.product_name}</Td>
            <Td>{formatNumber(d.qty_sold, { maximumFractionDigits: 4 })}</Td>
            <Td>
              {formatUnitPrice(d.sell_price, d.sell_currency)}
              {/* Converted at the broker's own rate, so an exact figure, not an estimate. */}
              {d.sell_currency !== 'EUR' && (
                <span className="tax-subtle"> ({formatUnitPrice(d.sell_price_eur)})</span>
              )}
            </Td>
            <Td>
              <span className="tax-fw-500" style={{ color: d.realized_pv >= 0 ? ui.text.success : ui.text.danger }}>
                {d.realized_pv > 0 ? '+' : ''}{formatEUR(d.realized_pv)}
              </span>
            </Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
