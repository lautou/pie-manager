// SPDX-License-Identifier: AGPL-3.0-or-later
// Characterization tests: WHEN each of useTransactionForm's effects fires, and what it writes.
// The rules each effect applies are unit-tested in utils/transactionFormRules.test.ts; these
// pin the triggers, including the cases where a list refetching must NOT re-run an effect
// (which would overwrite a fee the user typed, or wipe the form).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import '../i18n';
import type { Broker, Product, Transaction } from '../types';
import { makeBroker, makeProduct, makeTransaction } from '../../tests/utils/factories';

const state = vi.hoisted(() => ({
  brokers: [] as Broker[],
  products: [] as Product[],
  // undefined = not loaded yet (the hook then uses one shared empty list)
  monthCashTxs: undefined as Transaction[] | undefined,
  monthFxTxs: undefined as Transaction[] | undefined,
  ttfSetting: undefined as { value: string } | undefined,
  createMutateAsync: (() => Promise.resolve()) as (...args: unknown[]) => Promise<unknown>,
}));

vi.mock('../api/queries', () => ({
  useBrokers: () => ({ data: state.brokers }),
  useProducts: () => ({ data: state.products }),
  useTransactions: (_portfolioId: string, filters: { ticker?: string }, opts: { enabled: boolean }) => {
    if (!opts.enabled) return { data: undefined };
    return { data: filters.ticker ? state.monthFxTxs : state.monthCashTxs };
  },
  useSystemSetting: () => ({ data: state.ttfSetting }),
  useCreateTransaction: () => ({ isPending: false, mutateAsync: (...a: unknown[]) => state.createMutateAsync(...a) }),
  useUpdateTransaction: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

import { useTransactionForm } from './useTransactionForm';

const DW = 'Dépôt/Retrait';
const COURTAGE = 'FRAIS.COURTAGE.EUR';
const TTF = 'FRAIS.TTF.EUR';
const ev = {} as React.FormEvent;
const evInput = {} as React.FormEvent<HTMLInputElement>;

const flat3 = [{ type: 'flat' as const, up_to: null, value: 3 }];
const stock = makeProduct({ ticker: 'STOCK.PA', is_ttf_eligible: true });
const euroCash = makeProduct({ ticker: 'LIQUIDITE.EURO', instrument_type: 'Cash' });
const jpy = makeProduct({ ticker: 'JPYEUR=X', instrument_type: 'Cash', currency: 'EUR' });

interface Props {
  isOpen: boolean;
  editingTx: Transaction | null;
  linkedFees: Transaction[] | undefined;
}

function setup(initial: Partial<Props> = {}) {
  const initialProps: Props = { isOpen: true, editingTx: null, linkedFees: [], ...initial };
  return renderHook(
    (p: Props) => useTransactionForm(p.isOpen, '1', p.editingTx, p.linkedFees, vi.fn()),
    { initialProps },
  );
}

// A refetch that returns equal data as new objects (what a real refetch with changes elsewhere does).
const refetchBrokers = () => { state.brokers = state.brokers.map((b) => ({ ...b })); };
const refetchProducts = () => { state.products = state.products.map((p) => ({ ...p })); };

const feeOf = (fees: { ticker: string; amount: number }[], ticker: string) =>
  fees.find((f) => f.ticker === ticker)?.amount;

beforeEach(() => {
  state.brokers = [];
  state.products = [stock, euroCash, jpy];
  state.monthCashTxs = undefined;
  state.monthFxTxs = undefined;
  state.ttfSetting = undefined;
  state.createMutateAsync = () => Promise.resolve();
});

// ── Reset on open / edited transaction change ──────────────────────────────────

describe('reset effect — triggers: isOpen, editingTx', () => {
  const withdrawalTx = makeTransaction({
    id: 7, ticker: 'LIQUIDITE.EURO', quantity: -50, unit_price: 1, account_id: 1,
  });
  const sellTx = makeTransaction({ id: 8, ticker: 'STOCK.PA', quantity: 4, unit_price: 20, account_id: 1 });

  beforeEach(() => { state.brokers = [makeBroker({ id: 1 })]; });

  it('on mount, sets direction from the edited row (withdrawal)', () => {
    const { result } = setup({ editingTx: withdrawalTx, linkedFees: [] });
    expect(result.current.direction).toBe('withdrawal');
    expect(result.current.form.type).toBe(DW);
    expect(result.current.form.quantity).toBe(50);
  });

  it('re-runs when the edited transaction changes, clearing the error', async () => {
    state.createMutateAsync = () => Promise.reject(new Error('boom'));
    const { result, rerender } = setup({ editingTx: null });
    await act(async () => { await result.current.handleSubmit(); });
    expect(result.current.error).not.toBeNull();

    rerender({ isOpen: true, editingTx: sellTx, linkedFees: [] });
    expect(result.current.error).toBeNull();
    expect(result.current.form.ticker).toBe('STOCK.PA');
    expect(result.current.operationType).toBe('sell');
    expect(result.current.direction).toBe('deposit');

    rerender({ isOpen: true, editingTx: withdrawalTx, linkedFees: [] });
    expect(result.current.direction).toBe('withdrawal');
    expect(result.current.operationType).toBe('buy');
  });

  it('resets to an empty form when the edited transaction goes back to null', () => {
    const { result, rerender } = setup({ editingTx: withdrawalTx });
    act(() => { result.current.setOperationType('sell'); });
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.ticker).toBe('');
    expect(result.current.form.type).toBe('Actif');
    expect(result.current.direction).toBe('deposit');
    expect(result.current.operationType).toBe('buy');
  });

  it('re-runs when isOpen changes, wiping edits', () => {
    const { result, rerender } = setup({ editingTx: sellTx });
    act(() => { result.current.setField('quantity', 99); });
    rerender({ isOpen: false, editingTx: sellTx, linkedFees: [] });
    expect(result.current.form.quantity).toBe(4);
  });

  it('does not re-run when accounts, products or linked fees refetch', () => {
    const fee = makeTransaction({ id: 9, ticker: COURTAGE, type: 'Frais', quantity: -1, unit_price: 2 });
    const { result, rerender } = setup({ editingTx: withdrawalTx, linkedFees: [fee] });
    act(() => {
      result.current.setField('quantity', 77);
      result.current.setDirection('deposit');
      result.current.setOperationType('sell');
    });
    refetchBrokers();
    refetchProducts();
    rerender({ isOpen: true, editingTx: withdrawalTx, linkedFees: [{ ...fee, unit_price: 5 }] });
    expect(result.current.form.quantity).toBe(77);
    expect(result.current.direction).toBe('deposit');
    expect(result.current.operationType).toBe('sell');
    expect(feeOf(result.current.form.fees, COURTAGE)).toBe(2);
  });
});

// ── Broker default fee lines ───────────────────────────────────────────────────

describe('default fee lines effect — triggers: form.account_id, form.type', () => {
  beforeEach(() => {
    state.brokers = [makeBroker({ id: 1, default_fee_tickers: ['FRAIS.CUSTOM.EUR'] })];
  });

  it('applies the broker default lines when the account is picked on a new trade', () => {
    const { result } = setup();
    act(() => { result.current.handleAccountChange(ev, '1'); });
    expect(result.current.form.fees).toEqual([{ ticker: 'FRAIS.CUSTOM.EUR', amount: 0 }]);
  });

  it('re-applies them when the type comes back to Actif', () => {
    const { result } = setup();
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.handleTypeChange(ev, 'Frais'); });
    expect(result.current.form.fees).toEqual([]);
    act(() => { result.current.handleTypeChange(ev, 'Actif'); });
    expect(result.current.form.fees).toEqual([{ ticker: 'FRAIS.CUSTOM.EUR', amount: 0 }]);
  });

  it('is applied before the estimate, which then fills its own lines', () => {
    state.brokers = [makeBroker({ id: 1, commission_schedule: flat3, default_fee_tickers: ['FRAIS.CUSTOM.EUR'] })];
    const { result } = setup();
    act(() => {
      result.current.setField('quantity', 10);
      result.current.setField('unit_price', 100);
    });
    act(() => { result.current.handleAccountChange(ev, '1'); });
    expect(result.current.form.fees).toEqual([
      { ticker: 'FRAIS.CUSTOM.EUR', amount: 0 },
      { ticker: COURTAGE, amount: 3 },
    ]);
  });

  it('never applies in edit mode', () => {
    const tx = makeTransaction({ id: 3, account_id: 2, ticker: 'STOCK.PA' });
    const fee = makeTransaction({ id: 4, ticker: COURTAGE, type: 'Frais', quantity: -1, unit_price: 2 });
    state.brokers = [...state.brokers, makeBroker({ id: 2 })];
    const { result } = setup({ editingTx: tx, linkedFees: [fee] });
    act(() => { result.current.handleAccountChange(ev, '1'); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
  });

  it('keeps a typed fee when accounts or products refetch', () => {
    const { result, rerender } = setup();
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.setFees([{ ticker: 'FRAIS.CUSTOM.EUR', amount: 5 }]); });
    refetchBrokers();
    refetchProducts();
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: 'FRAIS.CUSTOM.EUR', amount: 5 }]);
  });
});

// ── Courtage/TTF estimate ──────────────────────────────────────────────────────

describe('estimate effect — triggers: quantity, unit_price, exchange_rate, operationType, account, type, ticker, additional executions', () => {
  beforeEach(() => { state.brokers = [makeBroker({ id: 1, commission_schedule: flat3 })]; });

  const fillTrade = (result: { current: ReturnType<typeof useTransactionForm> }) => {
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.handleTickerChange(ev, 'STOCK.PA'); });
    act(() => {
      result.current.setField('quantity', 10);
      result.current.setField('unit_price', 100);
    });
  };

  it('fills courtage and TTF on a new buy', () => {
    const { result } = setup();
    fillTrade(result);
    expect(feeOf(result.current.form.fees, COURTAGE)).toBe(3);
    expect(feeOf(result.current.form.fees, TTF)).toBe(4); // 1000 × 0.4 % default
  });

  it('re-estimates on operation type and additional executions changes', () => {
    const { result } = setup();
    fillTrade(result);
    act(() => { result.current.setOperationType('sell'); });
    expect(feeOf(result.current.form.fees, TTF)).toBe(0);
    act(() => { result.current.setOperationType('buy'); });
    act(() => {
      result.current.setField('additional_executions',
        [{ date: '2024-01-01', quantity: 10, unit_price: 100, exchange_rate: 1 }]);
    });
    expect(feeOf(result.current.form.fees, TTF)).toBe(8);
  });

  it('keeps a typed fee when accounts, products or the TTF setting change', () => {
    const { result, rerender } = setup();
    fillTrade(result);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 9 }, { ticker: TTF, amount: 1 }]); });
    refetchBrokers();
    refetchProducts();
    state.ttfSetting = { value: '0.003' };
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 9 }, { ticker: TTF, amount: 1 }]);
    // ...and the next real trigger uses the latest setting
    act(() => { result.current.setField('quantity', 20); });
    expect(feeOf(result.current.form.fees, TTF)).toBe(6);
  });

  it('never estimates in edit mode', () => {
    const tx = makeTransaction({ id: 3, account_id: 1, ticker: 'STOCK.PA', quantity: -10, unit_price: 100 });
    const { result } = setup({ editingTx: tx, linkedFees: [] });
    act(() => { result.current.setField('quantity', 20); });
    expect(result.current.form.fees).toEqual([]);
  });

  it('never estimates for a fractional sibling', () => {
    const tx = makeTransaction({ id: 3, account_id: 1, ticker: 'STOCK.PA', fractional_parent_id: 2 });
    const { result } = setup({ editingTx: tx, linkedFees: [] });
    act(() => { result.current.setField('unit_price', 300); });
    expect(result.current.form.fees).toEqual([]);
  });
});

// ── Withdrawal fee auto-fill ───────────────────────────────────────────────────

describe('withdrawal fee effect — triggers: isRetrait, account, this month\'s withdrawals, selectedAccount', () => {
  const withdrawal = makeTransaction({ id: 20, ticker: 'LIQUIDITE.EURO', quantity: -10, account_id: 1 });

  beforeEach(() => {
    state.brokers = [makeBroker({ id: 1, withdrawal_fee_eur: 2, withdrawal_first_free: true })];
  });

  const newWithdrawal = (result: { current: ReturnType<typeof useTransactionForm> }) => {
    act(() => { result.current.handleTypeChange(ev, DW); });
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.setDirection('withdrawal'); });
  };

  it('fills the fee once this month\'s withdrawals arrive', () => {
    const { result, rerender } = setup();
    newWithdrawal(result);
    // First withdrawal free while nothing loaded: no line
    expect(result.current.form.fees).toEqual([]);
    state.monthCashTxs = [withdrawal];
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
  });

  it('keeps a typed fee when nothing it depends on changes (loaded data, products refetch)', () => {
    state.monthCashTxs = [withdrawal];
    const { result, rerender } = setup();
    newWithdrawal(result);
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 7 }]); });
    refetchProducts();
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 7 }]);
  });

  it('re-fills over a typed fee when this month\'s withdrawals refetch as a new list', () => {
    state.monthCashTxs = [withdrawal];
    const { result, rerender } = setup();
    newWithdrawal(result);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 7 }]); });
    state.monthCashTxs = [{ ...withdrawal }];
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
  });

  it('re-fills over a typed fee when the accounts refetch as new objects (selectedAccount is a trigger)', () => {
    state.monthCashTxs = [withdrawal];
    const { result, rerender } = setup();
    newWithdrawal(result);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 7 }]); });
    refetchBrokers();
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
  });

  it('keeps a typed fee across renders while this month\'s withdrawals have not loaded', () => {
    state.brokers = [makeBroker({ id: 1, withdrawal_fee_eur: 2, withdrawal_first_free: false })];
    const { result, rerender } = setup();
    newWithdrawal(result);
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 7 }]); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 7 }]);
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 7 }]);
  });

  it('never fills in edit mode', () => {
    state.monthCashTxs = [withdrawal];
    const tx = makeTransaction({ id: 21, ticker: 'LIQUIDITE.EURO', quantity: -5, account_id: 1 });
    const { result } = setup({ editingTx: tx, linkedFees: [] });
    expect(result.current.direction).toBe('withdrawal');
    expect(result.current.form.fees).toEqual([]);
  });
});

// ── Withdrawal → deposit clears the fee ────────────────────────────────────────

describe('withdrawal fee clear effect — trigger: direction', () => {
  beforeEach(() => {
    state.brokers = [makeBroker({ id: 1, withdrawal_fee_eur: 2 })];
    state.monthCashTxs = [];
  });

  it('zeroes the fee when a new withdrawal switches back to a deposit', () => {
    const { result } = setup();
    act(() => { result.current.handleTypeChange(ev, DW); });
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.setDirection('withdrawal'); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
    act(() => { result.current.setDirection('deposit'); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 0 }]);
  });

  it('keeps the recorded fee in edit mode', () => {
    const tx = makeTransaction({ id: 21, ticker: 'LIQUIDITE.EURO', quantity: -5, account_id: 1 });
    const fee = makeTransaction({ id: 22, ticker: COURTAGE, type: 'Frais', quantity: -1, unit_price: 2 });
    const { result } = setup({ editingTx: tx, linkedFees: [fee] });
    expect(result.current.direction).toBe('withdrawal');
    act(() => { result.current.setDirection('deposit'); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 2 }]);
  });

  it('does not fire when only the type changes', () => {
    const { result } = setup();
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 5 }]); });
    act(() => { result.current.setField('type', DW); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 5 }]);
  });
});

// ── Monthly-limit FX fee auto-fill ─────────────────────────────────────────────

describe('monthly-limit FX fee effect — triggers: isRevolutFX, quantity, unit_price, exchange_rate, this month\'s FX rows', () => {
  beforeEach(() => {
    state.brokers = [makeBroker({ id: 1, monthly_free_eur: 0 })];
  });

  const newConversion = (result: { current: ReturnType<typeof useTransactionForm> }) => {
    act(() => { result.current.handleAccountChange(ev, '1'); });
    act(() => { result.current.handleTickerChange(ev, 'JPYEUR=X'); });
    act(() => { result.current.handleCurrencyChange(evInput, 'JPY'); });
    act(() => { result.current.setField('exchange_rate', 0.006); });
    act(() => { result.current.setField('quantity', 10000); });
  };

  it('keeps a typed fee when accounts or products refetch (data loaded)', () => {
    state.monthFxTxs = [];
    const { result, rerender } = setup();
    newConversion(result);
    expect(feeOf(result.current.form.fees, COURTAGE)).toBe(0.6);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 4 }]); });
    refetchBrokers();
    refetchProducts();
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 4 }]);
  });

  it('re-fills when this month\'s FX rows arrive', () => {
    // A 100 EUR allowance used up by an earlier 100 EUR conversion: the same 0.60 EUR on a
    // weekday (60 over the limit × 1 %) and at the weekend (60 × 1 %).
    state.brokers = [makeBroker({ id: 1, monthly_free_eur: 100 })];
    state.monthFxTxs = [];
    const { result, rerender } = setup();
    newConversion(result);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 4 }]); });
    state.monthFxTxs = [makeTransaction({ id: 30, ticker: 'JPYEUR=X', total_amount_eur: -100 })];
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 0.6 }]);
  });

  it('keeps a typed fee across renders while this month\'s FX rows have not loaded', () => {
    const { result, rerender } = setup();
    newConversion(result);
    act(() => { result.current.setFees([{ ticker: COURTAGE, amount: 4 }]); });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 4 }]);
    rerender({ isOpen: true, editingTx: null, linkedFees: [] });
    expect(result.current.form.fees).toEqual([{ ticker: COURTAGE, amount: 4 }]);
  });

  it('never fills in edit mode', () => {
    state.monthFxTxs = [];
    const tx = makeTransaction({ id: 31, ticker: 'JPYEUR=X', currency: 'JPY', exchange_rate: 0.006, quantity: -10000, unit_price: 1, account_id: 1 });
    const { result } = setup({ editingTx: tx, linkedFees: [] });
    expect(result.current.isRevolutFX).toBe(true);
    act(() => { result.current.setField('quantity', 20000); });
    expect(result.current.form.fees).toEqual([]);
  });
});
