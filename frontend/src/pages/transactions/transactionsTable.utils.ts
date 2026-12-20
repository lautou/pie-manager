// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from 'i18next';
import type { Transaction } from '../../types';
import { formatEUR, formatNativeCurrency } from '../../utils/format';
import { isCashTicker } from '../../utils/transactionConstants';

const NONE = '—';

type BalanceFields = Pick<Transaction, 'currency' | 'balance_currency' | 'balance_eur' | 'exchange_rate'>;

/**
 * IDs that carry the end-of-day balance per (account, date, currency).
 * Running balances are chained per account, so two accounts with rows in the same
 * currency on the same day each have their own closing row.
 * transactions is sorted by id DESC (most recent first), so the first
 * occurrence of each group is the latest transaction, the one whose running
 * balance is the closing balance for that day.
 */
export function endOfDayCurrencyIds(
  transactions: Pick<Transaction, 'id' | 'account_id' | 'date' | 'currency'>[],
): Set<number> {
  const seen = new Set<string>();
  const ids = new Set<number>();
  for (const tx of transactions) {
    const key = `${tx.account_id}:${tx.date}:${tx.currency}`;
    if (!seen.has(key)) {
      seen.add(key);
      ids.add(tx.id);
    }
  }
  return ids;
}

/**
 * The "Sens" column. Dépôt/Retrait (the LIQUIDITE.* pseudo-type) shows its own
 * direction; other Actif transactions show operation (Achat/Vente/Attribution);
 * Frais/Revenu have no "sens".
 */
export function directionLabel(t: TFunction, tx: Pick<Transaction, 'type' | 'ticker' | 'quantity' | 'operation'>): string {
  return tx.type !== 'Actif' ? NONE
    : isCashTicker(tx.ticker)
    ? (tx.quantity > 0 ? t('transactions.direction.deposit') : t('transactions.direction.withdrawal'))
    : tx.operation === 'Achat' ? t('transactions.direction.buy')
    : tx.operation === 'Vente' ? t('transactions.direction.sell')
    : tx.operation === 'Attribution' ? t('transactions.direction.grant')
    : NONE;
}

/** Native-currency closing balance: only on a non-EUR row that closes its (account, date, currency) group. */
export function balanceCurrencyCell(tx: BalanceFields, isEndOfDay: boolean): string {
  return isEndOfDay && tx.currency !== 'EUR' && tx.balance_currency != null
    ? formatNativeCurrency(tx.balance_currency, tx.currency, 2)
    : NONE;
}

/**
 * EUR closing balance: a non-EUR row shows balance_currency × exchange_rate (its raw
 * balance_eur is never displayed), an EUR row its balance_eur.
 */
export function balanceEurCell(tx: BalanceFields, isEndOfDay: boolean): string {
  return isEndOfDay
    ? tx.currency !== 'EUR' && tx.balance_currency != null
      ? formatEUR(tx.balance_currency * tx.exchange_rate)
      : tx.balance_eur != null ? formatEUR(tx.balance_eur) : NONE
    : NONE;
}
