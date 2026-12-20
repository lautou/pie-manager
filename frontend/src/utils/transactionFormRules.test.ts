// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Broker, Product, Transaction } from '../types';
import { makeBroker } from '../../tests/utils/factories';
import {
  type FormState,
  emptyForm, defaultExecRow, isDepositWithdrawalTx, formFromTransaction, initialOperationType,
  editDirection, tradeDefaultFees, estimateTradeFees, cashMovements, withdrawalFeeAutoFill,
  clearsWithdrawalFee, isMonthlyLimitFx, monthlyLimitFxFeeAutoFill, selectableProducts,
  isCashDirectDeposit, walletFields, mainWalletOf, tickerChangeFields, signedQuantity,
  operationFor, feesForSubmit, additionalExecutionsPayload,
} from './transactionFormRules';

const broker = (over: Partial<Broker> = {}): Broker =>
  makeBroker({ name: 'Broker A', withdrawal_fee_eur: 2.5, is_cto: true, ...over });

const product = (over: Partial<Product> = {}): Product => ({
  ticker: 'ETF1', name: 'ETF 1', category: 'Actif', instrument_type: 'ETF',
  currency: 'EUR', is_ttf_eligible: false, ...over,
});

const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: 10, portfolio_id: 1, account_id: 1, date: '2026-03-02', type: 'Actif', ticker: 'ETF1',
  currency: 'EUR', exchange_rate: 1, quantity: -3, unit_price: 50, unit_price_eur: 50,
  total_amount: -150, total_amount_eur: -150, balance_currency: null, balance_eur: null,
  linked_transaction_id: null, fractional_parent_id: null, ...over,
});

const form = (over: Partial<FormState> = {}): FormState => ({ ...emptyForm(), ...over });

afterEach(() => { vi.useRealTimers(); });

describe('emptyForm / defaultExecRow', () => {
  it('starts a new form on today as an Actif trade', () => {
    vi.useFakeTimers({ now: new Date(2026, 4, 7, 12) });
    expect(emptyForm()).toEqual({
      date: '2026-05-07', account_id: '', type: 'Actif', ticker: '', currency: '',
      exchange_rate: 1.0, quantity: 0, unit_price: 0, linked_transaction_id: null,
      fees: [], fractional_order: false, additional_executions: [],
    });
  });

  it('copies the order date, price and rate into a new execution row', () => {
    expect(defaultExecRow(form({ date: '2026-01-05', unit_price: 12, exchange_rate: 0.9 })))
      .toEqual({ date: '2026-01-05', quantity: 0, unit_price: 12, exchange_rate: 0.9 });
  });

  it('falls back to today when the order has no date', () => {
    vi.useFakeTimers({ now: new Date(2026, 4, 7, 12) });
    expect(defaultExecRow(form({ date: '' })).date).toBe('2026-05-07');
  });
});

describe('editing an existing transaction', () => {
  it('recognises a deposit/withdrawal row', () => {
    expect(isDepositWithdrawalTx(tx({ ticker: 'LIQUIDITE.USD' }))).toBe(true);
    expect(isDepositWithdrawalTx(tx({ ticker: 'ETF1' }))).toBe(false);
    expect(isDepositWithdrawalTx(tx({ type: 'Frais', ticker: 'LIQUIDITE.EURO' }))).toBe(false);
    expect(isDepositWithdrawalTx(tx({ ticker: '' }))).toBe(false);
    expect(isDepositWithdrawalTx(null)).toBe(false);
  });

  it('builds the form from the transaction, with absolute quantity and sorted fee lines', () => {
    const fees = [tx({ id: 12, ticker: 'FRAIS.TTF.EUR', unit_price: 0.6 }), tx({ id: 11, ticker: 'FRAIS.COURTAGE.EUR', unit_price: 2 })];
    expect(formFromTransaction(tx({ linked_transaction_id: 4 }), fees)).toEqual({
      date: '2026-03-02', account_id: '1', type: 'Actif', ticker: 'ETF1', currency: 'EUR',
      exchange_rate: 1, quantity: 3, unit_price: 50, linked_transaction_id: 4,
      fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }, { ticker: 'FRAIS.TTF.EUR', amount: 0.6 }],
      fractional_order: false, additional_executions: [],
    });
  });

  it('shows a deposit/withdrawal row under its own type, and no fees when they did not load', () => {
    const f = formFromTransaction(tx({ ticker: 'LIQUIDITE.EURO', quantity: -100 }), undefined);
    expect(f.type).toBe('Dépôt/Retrait');
    expect(f.fees).toEqual([]);
  });

  it.each([
    ['a new transaction', null, 'buy'],
    ['a grant', tx({ operation: 'Attribution', quantity: -5 }), 'grant'],
    ['a sale (positive quantity)', tx({ quantity: 5 }), 'sell'],
    ['a purchase (negative quantity)', tx({ quantity: -5 }), 'buy'],
    ['a deposit (cash ticker, positive quantity)', tx({ ticker: 'LIQUIDITE.EURO', quantity: 5 }), 'buy'],
    ['an income row', tx({ type: 'Revenu', quantity: 5 }), 'buy'],
  ] as const)('initial operation type of %s', (_label, t, expected) => {
    expect(initialOperationType(t)).toBe(expected);
  });

  it('treats a missing quantity as zero', () => {
    expect(initialOperationType(tx({ quantity: undefined as unknown as number }))).toBe('buy');
  });

  it('edits a negative deposit/withdrawal row as a withdrawal', () => {
    expect(editDirection(tx({ ticker: 'LIQUIDITE.EURO', quantity: -10 }), undefined, undefined)).toBe('withdrawal');
    expect(editDirection(tx({ ticker: 'LIQUIDITE.EURO', quantity: 10 }), undefined, undefined)).toBe('deposit');
  });

  it('edits a negative Cash product row in the account currency as a withdrawal', () => {
    const cash = product({ ticker: 'JPYEUR=X', instrument_type: 'Cash', currency: 'EUR' });
    expect(editDirection(tx({ ticker: 'JPYEUR=X', quantity: -10 }), cash, broker())).toBe('withdrawal');
    expect(editDirection(tx({ ticker: 'JPYEUR=X', quantity: -10 }), cash, broker({ currency: 'USD' }))).toBe('deposit');
  });

  it('never edits a trade as a withdrawal', () => {
    expect(editDirection(tx({ quantity: -10 }), product(), broker())).toBe('deposit');
  });
});

describe('tradeDefaultFees', () => {
  const b = broker({ default_fee_tickers: ['FRAIS.COURTAGE.EUR', 'FRAIS.COURTAGE.USD'] });

  it('pre-fills a new trade with the broker default fee lines, empty', () => {
    expect(tradeDefaultFees(false, 'Actif', b)).toEqual([
      { ticker: 'FRAIS.COURTAGE.EUR', amount: 0 }, { ticker: 'FRAIS.COURTAGE.USD', amount: 0 },
    ]);
  });

  it('clears the lines when no broker is selected', () => {
    expect(tradeDefaultFees(false, 'Actif', null)).toEqual([]);
  });

  it('does nothing in edit mode or for a non-trade type', () => {
    expect(tradeDefaultFees(true, 'Actif', b)).toBeNull();
    expect(tradeDefaultFees(false, 'Frais', b)).toBeNull();
  });
});

describe('estimateTradeFees', () => {
  const base = {
    quantity: 10, unitPrice: 100, exchangeRate: 1, operationType: 'buy' as const, type: 'Actif',
    additionalExecutions: [], broker: broker({ commission_schedule: [{ up_to: null, type: 'percent', value: 0.001 }] }),
    product: product({ is_ttf_eligible: true }), ttfRate: 0.004,
  };

  it('estimates courtage from the schedule and TTF on a TTF-eligible buy', () => {
    expect(estimateTradeFees(base)).toEqual({ courtage: 1, ttf: 4 });
  });

  it('adds every execution of a fractional order, each at its own rate like the saved payload', () => {
    const r = estimateTradeFees({
      ...base, exchangeRate: 2,
      additionalExecutions: [{ date: '2026-01-01', quantity: -5, unit_price: 100, exchange_rate: 9 }],
    });
    // 10*100*2 + 5*100*9 = 6500
    expect(r).toEqual({ courtage: 6.5, ttf: 26 });
  });

  it('values an extra execution without its own rate at the order rate', () => {
    const r = estimateTradeFees({
      ...base, exchangeRate: 2,
      additionalExecutions: [{ date: '2026-01-01', quantity: -5, unit_price: 100, exchange_rate: 0 }],
    });
    // (10*100 + 5*100) * 2 = 3000
    expect(r).toEqual({ courtage: 3, ttf: 12 });
  });

  it('charges no TTF on a sale or a non-eligible product', () => {
    expect(estimateTradeFees({ ...base, operationType: 'sell' })).toEqual({ courtage: 1, ttf: 0 });
    expect(estimateTradeFees({ ...base, product: product() })).toEqual({ courtage: 1, ttf: 0 });
    expect(estimateTradeFees({ ...base, product: undefined })).toEqual({ courtage: 1, ttf: 0 });
  });

  it('estimates no courtage for a broker without a schedule, or an unknown broker', () => {
    expect(estimateTradeFees({ ...base, broker: broker() })).toEqual({ courtage: 0, ttf: 4 });
    expect(estimateTradeFees({ ...base, broker: undefined })).toEqual({ courtage: 0, ttf: 4 });
  });

  it('skips a share grant entirely, even with a fair-value price', () => {
    expect(estimateTradeFees({ ...base, operationType: 'grant' })).toBeNull();
  });

  it('skips a non-trade type and a zero amount', () => {
    expect(estimateTradeFees({ ...base, type: 'Frais' })).toBeNull();
    expect(estimateTradeFees({ ...base, quantity: 0 })).toBeNull();
  });
});

describe('withdrawal fee', () => {
  const withdrawal = tx({ ticker: 'LIQUIDITE.EURO', quantity: -50 });
  const base = {
    isEditing: false, isWithdrawal: true, broker: broker(), accountId: '1',
    monthCashMovements: [] as Transaction[], wallets: ['EUR'],
  };

  it('keeps only the deposit/withdrawal rows of the month', () => {
    const deposit = tx({ ticker: 'LIQUIDITE.USD', quantity: 50 });
    expect(cashMovements([withdrawal, tx(), deposit, tx({ type: 'Frais', ticker: 'LIQUIDITE.EURO' })]))
      .toEqual([withdrawal, deposit]);
  });

  it('proposes the standard fee', () => {
    expect(withdrawalFeeAutoFill(base)).toBe(2.5);
  });

  it('makes the first withdrawal of the month free when the broker says so', () => {
    const b = broker({ withdrawal_first_free: true });
    expect(withdrawalFeeAutoFill({ ...base, broker: b })).toBe(0);
    expect(withdrawalFeeAutoFill({ ...base, broker: b, monthCashMovements: [withdrawal] })).toBe(2.5);
  });

  it('counts only this account\'s withdrawals, from any wallet', () => {
    const b = broker({ withdrawal_first_free: true });
    const other = tx({ account_id: 2, ticker: 'LIQUIDITE.EURO', quantity: -50 });
    const deposit = tx({ ticker: 'LIQUIDITE.EURO', quantity: 50 });
    const usd = tx({ ticker: 'LIQUIDITE.USD', currency: 'USD', quantity: -50 });
    expect(withdrawalFeeAutoFill({ ...base, broker: b, monthCashMovements: [other, deposit] })).toBe(0);
    expect(withdrawalFeeAutoFill({ ...base, broker: b, monthCashMovements: [usd] })).toBe(2.5);
  });

  it('proposes nothing when the account holds no EUR cash', () => {
    expect(withdrawalFeeAutoFill({ ...base, wallets: ['USD'] })).toBeNull();
  });

  it('proposes nothing in edit mode, for a deposit, or without a broker', () => {
    expect(withdrawalFeeAutoFill({ ...base, isEditing: true })).toBeNull();
    expect(withdrawalFeeAutoFill({ ...base, isWithdrawal: false })).toBeNull();
    expect(withdrawalFeeAutoFill({ ...base, broker: null })).toBeNull();
  });

  it('clears the fee when a new withdrawal goes back to a deposit', () => {
    expect(clearsWithdrawalFee(false, 'Dépôt/Retrait', 'deposit')).toBe(true);
    expect(clearsWithdrawalFee(true, 'Dépôt/Retrait', 'deposit')).toBe(false);
    expect(clearsWithdrawalFee(false, 'Actif', 'deposit')).toBe(false);
    expect(clearsWithdrawalFee(false, 'Dépôt/Retrait', 'withdrawal')).toBe(false);
  });
});

describe('monthly-limit FX fee', () => {
  const revolut = broker({ monthly_free_eur: 1000, above_monthly_rate: 0.005, weekend_rate: 0.01 });
  // Wednesday noon in New York; Saturday noon in New York
  const weekday = new Date('2026-03-04T17:00:00Z');
  const saturday = new Date('2026-03-07T17:00:00Z');
  const base = {
    isMonthlyLimitFx: true, isEditing: false, quantity: 100000, unitPrice: 1, exchangeRate: 0.006,
    monthFxTxs: [] as Transaction[], broker: revolut, now: weekday,
  };

  it('applies only to a broker with a monthly allowance, on the forex ticker', () => {
    expect(isMonthlyLimitFx(revolut, 'JPYEUR=X')).toBe(true);
    expect(isMonthlyLimitFx(revolut, 'USDEUR=X')).toBe(false);
    expect(isMonthlyLimitFx(broker(), 'JPYEUR=X')).toBe(false);
    expect(isMonthlyLimitFx(null, 'JPYEUR=X')).toBe(false);
  });

  it('is free within the monthly allowance on a weekday', () => {
    expect(monthlyLimitFxFeeAutoFill(base)).toBe(0);
  });

  it('charges the volume above the allowance, counting this month\'s earlier conversions', () => {
    const earlier = [tx({ total_amount_eur: -900 }), tx({ total_amount_eur: 100 })];
    // 600 + 1000 previous - 1000 free = 600 over, at 0.5%
    expect(monthlyLimitFxFeeAutoFill({ ...base, monthFxTxs: earlier })).toBe(3);
  });

  it('charges the weekend rate on the whole amount during the New York weekend', () => {
    expect(monthlyLimitFxFeeAutoFill({ ...base, now: saturday })).toBe(6);
  });

  it('falls back to the default rates when the broker is unknown', () => {
    // no allowance, 1% above it, weekend rate = above rate
    expect(monthlyLimitFxFeeAutoFill({ ...base, broker: null })).toBe(6);
    expect(monthlyLimitFxFeeAutoFill({ ...base, broker: null, now: saturday })).toBe(6);
  });

  it('proposes nothing in edit mode, off the forex ticker, or for a zero amount', () => {
    expect(monthlyLimitFxFeeAutoFill({ ...base, isEditing: true })).toBeNull();
    expect(monthlyLimitFxFeeAutoFill({ ...base, isMonthlyLimitFx: false })).toBeNull();
    expect(monthlyLimitFxFeeAutoFill({ ...base, quantity: 0 })).toBeNull();
  });
});

describe('field handlers', () => {
  const products = [
    product({ ticker: 'ETF1' }),
    product({ ticker: 'ETF2' }),
    product({ ticker: 'FRAIS.COURTAGE.EUR', category: 'Frais', instrument_type: null }),
    product({ ticker: 'LIQUIDITE.EURO', instrument_type: 'Cash' }),
    product({ ticker: 'JPYEUR=X', instrument_type: 'Cash', currency: 'EUR' }),
    product({ ticker: 'USSTOCK', currency: 'USD' }),
  ];

  it('offers no product for a deposit/withdrawal', () => {
    expect(selectableProducts(products, 'Dépôt/Retrait', broker())).toEqual([]);
  });

  it('offers fee products for Frais and non-LIQUIDITE products otherwise', () => {
    expect(selectableProducts(products, 'Frais', null).map((p) => p.ticker)).toEqual(['FRAIS.COURTAGE.EUR']);
    expect(selectableProducts(products, 'Actif', broker()).map((p) => p.ticker))
      .toEqual(['ETF1', 'ETF2', 'JPYEUR=X', 'USSTOCK']);
  });

  it('restricts the products to the broker allowed tickers', () => {
    expect(selectableProducts(products, 'Actif', broker({ allowed_tickers: ['ETF2', 'LIQUIDITE.EURO'] }))
      .map((p) => p.ticker)).toEqual(['ETF2']);
  });

  it('treats a Cash product in the account currency as a direct cash movement', () => {
    const jpy = products[4];
    expect(isCashDirectDeposit(jpy, broker())).toBe(true);
    expect(isCashDirectDeposit(jpy, broker({ currency: 'USD' }))).toBe(false);
    expect(isCashDirectDeposit(products[0], broker())).toBe(false);
    expect(isCashDirectDeposit(null, null)).toBe(false);
  });

  it('targets a wallet by its cash product, at rate 1 for EUR and the typed rate otherwise', () => {
    expect(walletFields('EUR', 0.9)).toEqual({ ticker: 'LIQUIDITE.EURO', currency: 'EUR', exchange_rate: 1.0 });
    expect(walletFields('USD', 0.9)).toEqual({ ticker: 'LIQUIDITE.USD', currency: 'USD', exchange_rate: 0.9 });
  });

  it('moves to the main wallet of the new account, EUR for an unlisted one', () => {
    const brokers = [broker(), broker({ id: 2, currency: 'USD' })];
    expect(mainWalletOf(brokers, '2')).toBe('USD');
    expect(mainWalletOf(brokers, '9')).toBe('EUR');
  });

  describe('tickerChangeFields', () => {
    const prev = { exchange_rate: 0.9, unit_price: 42 };

    it('takes the currency of a known product and keeps the typed price', () => {
      expect(tickerChangeFields(products, 'USSTOCK', prev))
        .toEqual({ ticker: 'USSTOCK', currency: 'USD', exchange_rate: 0.9, unit_price: 42 });
    });

    it('resets the rate to 1 for a EUR product', () => {
      expect(tickerChangeFields(products, 'ETF1', prev))
        .toEqual({ ticker: 'ETF1', currency: 'EUR', exchange_rate: 1.0, unit_price: 42 });
    });

    it('holds the foreign currency of a forex position, at unit price 1', () => {
      expect(tickerChangeFields(products, 'JPYEUR=X', prev))
        .toEqual({ ticker: 'JPYEUR=X', currency: 'JPY', exchange_rate: 0.9, unit_price: 1.0 });
    });

    it('leaves the currency empty for an unknown ticker', () => {
      expect(tickerChangeFields(products, 'UNKNOWN', prev))
        .toEqual({ ticker: 'UNKNOWN', currency: '', exchange_rate: 0.9, unit_price: 42 });
    });
  });
});

describe('submit', () => {
  const base = {
    type: 'Actif', direction: 'deposit' as const, isCashDirectDeposit: false, flatFee: true,
    operationType: 'buy' as const, quantity: 7,
  };

  it.each([
    ['a deposit', { type: 'Dépôt/Retrait', quantity: -7 }, 7],
    ['a withdrawal', { type: 'Dépôt/Retrait', direction: 'withdrawal' as const }, -7],
    ['a direct cash deposit', { isCashDirectDeposit: true, quantity: -7 }, 7],
    ['a direct cash withdrawal', { isCashDirectDeposit: true, direction: 'withdrawal' as const }, -7],
    ['a flat fee', { type: 'Frais' }, -1],
    ['a per-unit fee', { type: 'Frais', flatFee: false }, -7],
    ['an income', { type: 'Revenu', quantity: -7 }, 7],
    ['a purchase', {}, -7],
    ['a grant', { operationType: 'grant' as const }, -7],
    ['a sale', { operationType: 'sell' as const, quantity: -7 }, 7],
    ['an unknown type', { type: 'Autre', quantity: -7 }, -7],
  ])('signs the quantity of %s', (_label, over, expected) => {
    expect(signedQuantity({ ...base, ...over })).toBe(expected);
  });

  it('labels the operation of a real instrument only', () => {
    expect(operationFor('Actif', false, 'buy')).toBe('Achat');
    expect(operationFor('Actif', false, 'sell')).toBe('Vente');
    expect(operationFor('Actif', false, 'grant')).toBe('Attribution');
    expect(operationFor('Actif', true, 'buy')).toBeUndefined();
    expect(operationFor('Dépôt/Retrait', false, 'buy')).toBeUndefined();
  });

  describe('feesForSubmit', () => {
    const fees = [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }, { ticker: 'FRAIS.TTF.EUR', amount: 0 }];
    const sent = [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }];

    it('sends the non-empty lines of a trade or a deposit/withdrawal', () => {
      expect(feesForSubmit(form({ fees }), 'buy', null, [])).toEqual(sent);
      expect(feesForSubmit(form({ type: 'Dépôt/Retrait', fees }), 'buy', null, [])).toEqual(sent);
    });

    it('sends no fees for a grant or a non-trade type', () => {
      expect(feesForSubmit(form({ fees }), 'grant', null, [])).toEqual([]);
      expect(feesForSubmit(form({ type: 'Revenu', fees }), 'buy', null, [])).toEqual([]);
    });

    it('leaves fees untouched for a fractional execution or when they did not load', () => {
      expect(feesForSubmit(form({ fees }), 'buy', tx({ fractional_parent_id: 3 }), [])).toBeUndefined();
      expect(feesForSubmit(form({ fees }), 'buy', tx(), undefined)).toBeUndefined();
    });
  });

  describe('additionalExecutionsPayload', () => {
    const execs = [
      { date: '2026-01-02', quantity: 3, unit_price: 10, exchange_rate: 0.8 },
      { date: '2026-01-03', quantity: -2, unit_price: 11, exchange_rate: 0 },
    ];
    const order = form({ fractional_order: true, exchange_rate: 0.9, additional_executions: execs });

    it('signs each execution like the order, using the order rate when a row has none', () => {
      expect(additionalExecutionsPayload(order, 'buy', false)).toEqual([
        { date: '2026-01-02', quantity: -3, unit_price: 10, exchange_rate: 0.8 },
        { date: '2026-01-03', quantity: -2, unit_price: 11, exchange_rate: 0.9 },
      ]);
      expect(additionalExecutionsPayload(order, 'sell', false).map((e) => e.quantity)).toEqual([3, 2]);
    });

    it('sends none for a non-fractional order, a non-trade type, or in edit mode', () => {
      expect(additionalExecutionsPayload({ ...order, fractional_order: false }, 'buy', false)).toEqual([]);
      expect(additionalExecutionsPayload({ ...order, type: 'Frais' }, 'buy', false)).toEqual([]);
      expect(additionalExecutionsPayload(order, 'buy', true)).toEqual([]);
    });
  });
});
