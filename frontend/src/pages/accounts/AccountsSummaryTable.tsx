// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Table, Thead, Tbody, Tr, Th, Td, type SortByDirection } from '@patternfly/react-table';
import { formatEUR, formatCashBreakdown, formatNumber } from '../../utils/format';
import type { AccountSummary } from '../../types';
import { SUMM_COL, getAccountColor } from './accounts.utils';

/** One row per account: cash (with its wallets), securities, total and share of the total. */
export default function AccountsSummaryTable({ accounts, grandTotal, sortBy, onSort }: {
  accounts: AccountSummary[];
  grandTotal: number;
  sortBy: { index: number; direction: SortByDirection };
  onSort: (event: React.MouseEvent, index: number, direction: SortByDirection) => void;
}) {
  const { t } = useTranslation();
  return (
    <Table aria-label={t('accountsSummary.summaryByAccount')} variant="compact">
      <Thead>
        <Tr>
          <Th sort={{ sortBy, onSort, columnIndex: SUMM_COL.name }}>{t('common.account')}</Th>
          <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: SUMM_COL.cash }}>{t('accountsSummary.cash')}</Th>
          <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: SUMM_COL.positions }}>{t('accountsSummary.securities')}</Th>
          <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: SUMM_COL.total }}>{t('accountsSummary.total')}</Th>
          <Th modifier="nowrap" sort={{ sortBy, onSort, columnIndex: SUMM_COL.pct }}>{t('accountsSummary.pctOfTotal')}</Th>
        </Tr>
      </Thead>
      <Tbody>
        {accounts.map((account) => (
          <Tr key={account.id}>
            <Td>
              <span
                className="pt-swatch"
                style={{ backgroundColor: getAccountColor(account) }}
              />
              <strong>{account.name}</strong>
            </Td>
            <Td>
              {formatEUR(account.cash_balance_eur)}
              {formatCashBreakdown(account.cash_balances) && (
                <div title={t('accountsSummary.walletsDetail')} className="pt-small-note">
                  {formatCashBreakdown(account.cash_balances)}
                </div>
              )}
            </Td>
            <Td>{formatEUR(account.positions_value_eur)}</Td>
            <Td className="pt-cell-bold">{formatEUR(account.total_eur)}</Td>
            <Td className="pt-cell-subtle">
              {grandTotal > 0
                ? formatNumber((account.total_eur / grandTotal * 100), {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  }) + ' %'
                : '—'}
            </Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
