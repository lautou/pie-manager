// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { formatEUR, formatNativeCurrency } from '../../utils/format';
import { balanceCurrencyCell, balanceEurCell, directionLabel, endOfDayCurrencyIds } from './transactionsTable.utils';

const t = ((key: string) => key) as unknown as TFunction;

describe('endOfDayCurrencyIds', () => {
  it('keeps the first (highest id) row of each (account, date, currency) group', () => {
    const ids = endOfDayCurrencyIds([
      { id: 5, account_id: 1, date: '2026-01-02', currency: 'EUR' },
      { id: 4, account_id: 1, date: '2026-01-02', currency: 'USD' },
      { id: 3, account_id: 1, date: '2026-01-02', currency: 'EUR' },
      { id: 2, account_id: 1, date: '2026-01-01', currency: 'EUR' },
      { id: 1, account_id: 1, date: '2026-01-01', currency: 'USD' },
    ]);
    expect([...ids]).toEqual([5, 4, 2, 1]);
  });

  it('keeps one closing row per account when two accounts share a day and currency', () => {
    const ids = endOfDayCurrencyIds([
      { id: 3, account_id: 2, date: '2026-01-02', currency: 'EUR' },
      { id: 2, account_id: 1, date: '2026-01-02', currency: 'EUR' },
      { id: 1, account_id: 2, date: '2026-01-02', currency: 'EUR' },
    ]);
    expect([...ids]).toEqual([3, 2]);
  });

  it('returns an empty set for no transactions', () => {
    expect(endOfDayCurrencyIds([]).size).toBe(0);
  });
});

describe('directionLabel', () => {
  const base = { ticker: 'ETF.A', quantity: -1, operation: null };

  it.each([
    [{ ...base, type: 'Frais' }, '—'],
    [{ ...base, type: 'Revenu', operation: 'Achat' }, '—'],
    [{ ...base, type: 'Actif', ticker: 'LIQUIDITE.EURO', quantity: 10 }, 'transactions.direction.deposit'],
    [{ ...base, type: 'Actif', ticker: 'LIQUIDITE.USD', quantity: -10 }, 'transactions.direction.withdrawal'],
    [{ ...base, type: 'Actif', operation: 'Achat' }, 'transactions.direction.buy'],
    [{ ...base, type: 'Actif', operation: 'Vente' }, 'transactions.direction.sell'],
    [{ ...base, type: 'Actif', operation: 'Attribution' }, 'transactions.direction.grant'],
    [{ ...base, type: 'Actif', operation: null }, '—'],
  ])('%o → %s', (tx, expected) => {
    expect(directionLabel(t, tx)).toBe(expected);
  });
});

describe('balance cells', () => {
  const usd = { currency: 'USD', balance_currency: 200, balance_eur: 999, exchange_rate: 0.5 };
  const eur = { currency: 'EUR', balance_currency: 50, balance_eur: 50, exchange_rate: 1 };

  it('show nothing on a row that does not close its day', () => {
    expect(balanceCurrencyCell(usd, false)).toBe('—');
    expect(balanceEurCell(usd, false)).toBe('—');
  });

  it('value a non-EUR row from balance_currency × exchange_rate, never balance_eur', () => {
    expect(balanceCurrencyCell(usd, true)).toBe(formatNativeCurrency(200, 'USD', 2));
    expect(balanceEurCell(usd, true)).toBe(formatEUR(100));
  });

  it('show an EUR row its balance_eur and no native balance', () => {
    expect(balanceCurrencyCell(eur, true)).toBe('—');
    expect(balanceEurCell(eur, true)).toBe(formatEUR(50));
  });

  it('fall back to balance_eur for a non-EUR row without a currency balance, else nothing', () => {
    expect(balanceCurrencyCell({ ...usd, balance_currency: null }, true)).toBe('—');
    expect(balanceEurCell({ ...usd, balance_currency: null }, true)).toBe(formatEUR(999));
    expect(balanceEurCell({ ...eur, balance_eur: null }, true)).toBe('—');
  });
});
