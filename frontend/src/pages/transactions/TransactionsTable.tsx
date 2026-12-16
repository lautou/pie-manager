// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { PencilAltIcon, TrashIcon } from '@patternfly/react-icons';
import type { Product, Transaction } from '../../types';
import TickerLink from '../../components/TickerLink';
import { formatEUR, formatEUR3, formatQty as fmtQty, formatNativeCurrency } from '../../utils/format';
import { valueLabel } from '../../utils/valueLabels';
import { currencyColors } from '../../utils/currencyColors';
import { balanceCurrencyCell, balanceEurCell, directionLabel, endOfDayCurrencyIds } from './transactionsTable.utils';

// Use the centralized formatters (UI locale)
const formatQty = (val: number) => fmtQty(val);

interface TransactionsTableProps {
  /** The whole (filtered) result set: end-of-day balances are decided on it, not on the page. */
  transactions: Transaction[];
  /** The rows of the current page. */
  rows: Transaction[];
  showDevise: boolean;
  accountMap: Map<number, string>;
  productByTicker: Map<string, Product>;
  onEdit: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
  onTickerClick: (ticker: string) => void;
}

export default function TransactionsTable({
  transactions, rows, showDevise, accountMap, productByTicker, onEdit, onDelete, onTickerClick,
}: TransactionsTableProps) {
  const { t } = useTranslation();
  const endOfDayIds = useMemo(() => endOfDayCurrencyIds(transactions), [transactions]);

  return (
    <Table aria-label={t('transactions.title')} variant="compact">
      <Thead>
        <Tr>
          <Th>{t('transactions.fields.date')}</Th>
          <Th>{t('transactions.fields.account')}</Th>
          <Th>{t('transactions.fields.type')}</Th>
          <Th>{t('transactions.fields.direction')}</Th>
          <Th>{t('transactions.fields.ticker')}</Th>
          <Th modifier="nowrap">{t('transactions.fields.quantity')}</Th>
          {showDevise && <Th modifier="nowrap">{t('transactions.fields.unitPriceCurrency')}</Th>}
          <Th modifier="nowrap">{t('transactions.fields.unitPriceEur')}</Th>
          {showDevise && <Th modifier="nowrap">{t('transactions.fields.totalCurrency')}</Th>}
          <Th modifier="nowrap">{t('common.total')} EUR</Th>
          {showDevise && <Th modifier="nowrap">{t('transactions.fields.balanceCurrency')}</Th>}
          <Th modifier="nowrap">{t('transactions.fields.balanceEur')}</Th>
          <Th>{t('common.actions')}</Th>
        </Tr>
      </Thead>
      <Tbody>
        {rows.length === 0 ? (
          <Tr>
            <Td colSpan={showDevise ? 13 : 10} style={{ textAlign: 'center', color: 'var(--pf-t--global--text--color--subtle)' }}>
              {t('transactions.noTransactions')}
            </Td>
          </Tr>
        ) : (
          rows.map((tx) => {
            const rowBg = currencyColors(tx.currency).bg;
            const isEndOfDay = endOfDayIds.has(tx.id);
            const tickerLink = (
              <TickerLink
                ticker={tx.ticker}
                instrumentType={productByTicker.get(tx.ticker)?.instrument_type}
                onClick={onTickerClick}
              />
            );
            return (
            <Tr key={tx.id} style={{ backgroundColor: rowBg }}>
              <Td dataLabel={t('transactions.fields.date')}>{tx.date}</Td>
              <Td dataLabel={t('transactions.fields.account')}>{accountMap.get(tx.account_id) ?? tx.account_id}</Td>
              <Td dataLabel={t('transactions.fields.type')}>{valueLabel(t, 'transactionType', tx.type)}</Td>
              <Td dataLabel={t('transactions.fields.direction')}>{directionLabel(t, tx)}</Td>
              <Td dataLabel={t('transactions.fields.ticker')}>
                {productByTicker.has(tx.ticker) ? (
                  <Tooltip content={productByTicker.get(tx.ticker)?.name}>
                    <span style={{ cursor: 'help', textDecoration: 'underline dotted' }}>
                      {tickerLink}
                    </span>
                  </Tooltip>
                ) : tickerLink}
              </Td>
              <Td dataLabel={t('transactions.fields.quantity')} modifier="nowrap">
                {formatQty(tx.quantity)}
              </Td>
              {showDevise && (
              <Td dataLabel={t('transactions.fields.unitPriceCurrency')} modifier="nowrap">
                {tx.currency === 'EUR'
                  ? '—'
                  : formatNativeCurrency(tx.unit_price, tx.currency, 3, 0)}
              </Td>
              )}
              <Td dataLabel={t('transactions.fields.unitPriceEur')} modifier="nowrap">
                {formatEUR3(tx.unit_price_eur)}
              </Td>
              {showDevise && (
              <Td dataLabel={t('transactions.fields.totalCurrency')} modifier="nowrap">
                {tx.currency === 'EUR'
                  ? '—'
                  : formatNativeCurrency(tx.total_amount, tx.currency, 3, 0)}
              </Td>
              )}
              <Td dataLabel={`${t('common.total')} EUR`} modifier="nowrap">
                {formatEUR(tx.total_amount_eur)}
              </Td>
              {showDevise && (
              <Td dataLabel={t('transactions.fields.balanceCurrency')} modifier="nowrap">
                {balanceCurrencyCell(tx, isEndOfDay)}
              </Td>
              )}
              <Td dataLabel={t('transactions.fields.balanceEur')} modifier="nowrap">
                {balanceEurCell(tx, isEndOfDay)}
              </Td>
              <Td dataLabel={t('common.actions')} modifier="nowrap">
                <Button icon={<PencilAltIcon />}
                  variant="plain"
                  aria-label={t('common.edit')}
                  onClick={() => onEdit(tx)}
                  style={{ padding: '0 0.5rem' }}
                 />
                <Button icon={<TrashIcon />}
                  variant="plain"
                  aria-label={t('common.delete')}
                  onClick={() => onDelete(tx)}
                  style={{ padding: '0 0.5rem', color: 'var(--pf-t--global--text--color--status--danger--default)' }}
                 />
              </Td>
            </Tr>
            );
          })
        )}
      </Tbody>
    </Table>
  );
}
