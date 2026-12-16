// SPDX-License-Identifier: AGPL-3.0-or-later
// The hook's wiring of the monthly-limit FX fee auto-fill (the rule itself is unit-tested in
// utils/transactionFormRules.test.ts). The page tests never fill this fee in.
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import '../i18n';
import type { Broker, Product, Transaction } from '../types';

const fxBroker: Broker = {
  id: 1, portfolio_ids: [1], name: 'Broker FX', currency: 'EUR',
  commission_schedule: null, allowed_tickers: null,
  withdrawal_fee_eur: 0, withdrawal_first_free: false,
  commission_profile: null, commission_sale_rate: 0, include_fees_in_cump: false,
  monthly_free_eur: 0, above_monthly_rate: 0.01, weekend_rate: null, is_cto: false,
};
const jpy: Product = {
  ticker: 'JPYEUR=X', name: 'JPY', category: 'Actif', instrument_type: 'Cash',
  currency: 'EUR', is_ttf_eligible: false,
};

vi.mock('../api/queries', () => ({
  useBrokers: () => ({ data: [fxBroker] }),
  useProducts: () => ({ data: [jpy] }),
  useTransactions: () => ({ data: [] as Transaction[] }),
  useSystemSetting: () => ({ data: undefined }),
  useCreateTransaction: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateTransaction: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

import { useTransactionForm } from './useTransactionForm';

describe('useTransactionForm — monthly-limit FX fee', () => {
  it('fills the EUR courtage line with the FX commission of a new conversion', () => {
    const { result } = renderHook(() => useTransactionForm(true, '1', null, [], vi.fn()));
    const ev = {} as React.FormEvent;
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.handleTickerChange(ev, 'JPYEUR=X'); });
    act(() => { result.current.setField('exchange_rate', 0.006); });
    act(() => { result.current.setField('quantity', 10000); });

    expect(result.current.isRevolutFX).toBe(true);
    // 10000 JPY × 0.006 = 60 EUR, no free allowance, 1% → 0.60 EUR
    expect(result.current.form.fees).toEqual([{ ticker: 'FRAIS.COURTAGE.EUR', amount: 0.6 }]);
  });
});
