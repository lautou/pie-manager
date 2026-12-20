// SPDX-License-Identifier: AGPL-3.0-or-later
// Business rules of the transaction form (TransactionModal), as pure functions: inputs in,
// result out, no React. hooks/useTransactionForm.ts keeps the form state and effects and
// calls these to decide what each effect or handler does.
import type { Broker, Product, Transaction } from '../types';
import type { FeeLinePayload } from '../api/queries';
import { computeCommission, isWeekendNewYork, computeMonthlyLimitFXCommission } from './commission';
import { localDateStr } from './format';
import { cashTicker, isCashTicker } from './transactionConstants';
import { type FeeLine, feeLinesFromLinked, defaultFeeLines, feeLinesPayload } from './feeLines';
import { executionRate, fractionalOrderTotals } from './fractionalExecutions';

export interface ExecutionRow {
  date: string;
  quantity: number;
  unit_price: number;
  exchange_rate: number;
}

export interface FormState {
  date: string;
  account_id: string;
  type: string;
  ticker: string;
  currency: string;
  exchange_rate: number;
  quantity: number;
  unit_price: number;
  linked_transaction_id: number | null;
  fees: FeeLine[];
  fractional_order: boolean;
  additional_executions: ExecutionRow[];
}

export type OperationType = 'buy' | 'sell' | 'grant';
export type Direction = 'deposit' | 'withdrawal';

export const DEPOSIT_WITHDRAWAL_TYPE = 'Dépôt/Retrait';
// The only forex position the monthly-limit FX fee applies to.
export const MONTHLY_LIMIT_FX_TICKER = 'JPYEUR=X';

export const emptyForm = (): FormState => ({
  date: localDateStr(),
  account_id: '',
  type: 'Actif',
  ticker: '',
  currency: '',
  exchange_rate: 1.0,
  quantity: 0,
  unit_price: 0,
  linked_transaction_id: null,
  fees: [],
  fractional_order: false,
  additional_executions: [],
});

export const defaultExecRow = (f: FormState): ExecutionRow => ({
  date: f.date || localDateStr(),
  quantity: 0,
  unit_price: f.unit_price,
  exchange_rate: f.exchange_rate,
});

// ── Editing an existing transaction ─────────────────────────────────────────

/** A deposit/withdrawal: a LIQUIDITE.* Actif row, any currency. */
export const isDepositWithdrawalTx = (tx: Transaction | null): boolean =>
  tx?.type === 'Actif' && !!tx?.ticker && isCashTicker(tx.ticker);

/** The form's fields for an edited transaction, its fees loaded as fee lines. */
export function formFromTransaction(tx: Transaction, linkedFees: Transaction[] | undefined): FormState {
  return {
    date: tx.date,
    account_id: String(tx.account_id),
    type: isDepositWithdrawalTx(tx) ? DEPOSIT_WITHDRAWAL_TYPE : tx.type,
    ticker: tx.ticker,
    currency: tx.currency,
    exchange_rate: tx.exchange_rate,
    quantity: Math.abs(tx.quantity),
    unit_price: tx.unit_price,
    linked_transaction_id: tx.linked_transaction_id,
    fees: feeLinesFromLinked(linkedFees ?? []),
    fractional_order: false,
    additional_executions: [],
  };
}

/** Achat/Vente/Attribution toggle for an edited transaction ('buy' for a new one). */
export function initialOperationType(tx: Transaction | null): OperationType {
  if (tx?.operation === 'Attribution') return 'grant';
  return tx?.type === 'Actif' && !isCashTicker(tx.ticker) && (tx.quantity ?? 0) > 0 ? 'sell' : 'buy';
}

/** Deposit/Withdrawal toggle for an edited transaction: a withdrawal is a direct cash
 *  movement (a deposit/withdrawal row, or a Cash product in the account's currency) with a
 *  negative quantity. */
export function editDirection(tx: Transaction, product: Product | undefined, broker: Broker | undefined): Direction {
  const isCashDirect = isDepositWithdrawalTx(tx)
    || (product?.instrument_type === 'Cash' && product?.currency === broker?.currency);
  return isCashDirect && tx.quantity < 0 ? 'withdrawal' : 'deposit';
}

// ── Fee auto-fills (never in edit mode: a recorded fee is what the broker charged) ──

/** A new trade's starting fee lines: the broker's default fee products, empty. null when
 *  they don't apply (edit mode, or not a trade). */
export function tradeDefaultFees(isEditing: boolean, type: string, broker: Broker | null): FeeLine[] | null {
  if (isEditing || type !== 'Actif') return null;
  return defaultFeeLines(broker);
}

export interface TradeFeeInput {
  quantity: number;
  unitPrice: number;
  exchangeRate: number;
  operationType: OperationType;
  type: string;
  additionalExecutions: ExecutionRow[];
  broker: Broker | undefined;
  product: Product | undefined;
  ttfRate: number;
}

/** Estimated EUR courtage and TTF of a trade, all executions combined; null when no
 *  estimate applies (not a trade, a share grant, or a zero amount). A grant never incurs
 *  brokerage or TTF, so a manually entered fair-value price must not produce one. */
export function estimateTradeFees(input: TradeFeeInput): { courtage: number; ttf: number } | null {
  const { quantity, unitPrice, exchangeRate, operationType, type, additionalExecutions, broker, product, ttfRate } = input;
  if (type !== 'Actif' || operationType === 'grant') return null;
  // Each extra execution at its own rate, like the saved payload (the order's when left empty).
  const amount = fractionalOrderTotals(
    { quantity, unit_price: unitPrice, exchange_rate: exchangeRate }, additionalExecutions,
  ).eur;
  if (amount === 0) return null;
  const courtage = broker?.commission_schedule
    ? Math.round(computeCommission(amount, broker.commission_schedule) * 100) / 100
    : 0;
  const ttf = operationType === 'buy' && product?.is_ttf_eligible
    ? Math.round(amount * ttfRate * 100) / 100
    : 0;
  return { courtage, ttf };
}

/** Deposit/withdrawal rows of the account's transactions (LIQUIDITE.* Actif rows). */
export const cashMovements = (txs: Transaction[]): Transaction[] =>
  txs.filter((tx) => tx.type === 'Actif' && isCashTicker(tx.ticker));

export interface WithdrawalFeeInput {
  isEditing: boolean;
  isWithdrawal: boolean;
  broker: Broker | null;
  accountId: string;
  /** This month's deposit/withdrawal rows on the account, from every wallet. */
  monthCashMovements: Transaction[];
  wallets: string[];
}

/** The EUR withdrawal fee to propose, or null when none is proposed. The broker counts this
 *  month's withdrawals whatever their wallet (decision 21 of issue #186): the first one is
 *  free when the broker says so. The fee is a EUR amount, proposed only when the account
 *  holds EUR cash to pay it from. */
export function withdrawalFeeAutoFill(input: WithdrawalFeeInput): number | null {
  const { isEditing, isWithdrawal, broker, accountId, monthCashMovements, wallets } = input;
  if (isEditing || !isWithdrawal || !broker) return null;
  const withdrawalsThisMonth = monthCashMovements.filter(
    (tx) => tx.account_id === Number(accountId) && tx.quantity < 0
  ).length;
  const fee = broker.withdrawal_first_free && withdrawalsThisMonth === 0 ? 0 : broker.withdrawal_fee_eur;
  return wallets.includes('EUR') ? fee : null;
}

/** Switching a new withdrawal back to a deposit drops the auto-filled withdrawal fee. */
export const clearsWithdrawalFee = (isEditing: boolean, type: string, direction: Direction): boolean =>
  !isEditing && type === DEPOSIT_WITHDRAWAL_TYPE && direction === 'deposit';

/** A broker with a free monthly FX allowance (monthly_free_eur set), on the forex ticker. */
export const isMonthlyLimitFx = (broker: Broker | null, ticker: string): boolean =>
  (broker?.monthly_free_eur ?? null) !== null && ticker === MONTHLY_LIMIT_FX_TICKER;

export interface MonthlyLimitFxFeeInput {
  isMonthlyLimitFx: boolean;
  isEditing: boolean;
  quantity: number;
  unitPrice: number;
  exchangeRate: number;
  /** This month's earlier conversions on the account (a new transaction: none is this one). */
  monthFxTxs: Transaction[];
  broker: Broker | null;
  now: Date;
}

/** The FX commission of a conversion on a monthly-limit broker (e.g. Revolut), or null when
 *  none is proposed (not such a conversion, edit mode, or a zero amount). */
export function monthlyLimitFxFeeAutoFill(input: MonthlyLimitFxFeeInput): number | null {
  const { quantity, unitPrice, exchangeRate, monthFxTxs, broker, now } = input;
  if (!input.isMonthlyLimitFx || input.isEditing) return null;
  const amount = Math.abs(quantity * unitPrice * exchangeRate);
  if (amount === 0) return null;
  const prevVolume = monthFxTxs.reduce((sum, tx) => sum + Math.abs(tx.total_amount_eur), 0);
  const weekend = isWeekendNewYork(now);
  return computeMonthlyLimitFXCommission(
    amount, prevVolume, weekend,
    broker?.monthly_free_eur ?? 0,
    broker?.above_monthly_rate ?? 0.01,
    broker?.weekend_rate ?? null,
  );
}

// ── Field handlers ──────────────────────────────────────────────────────────

/** Products the ticker select offers: none for a deposit/withdrawal (ticker set from the
 *  wallet), fee products for Frais, other non-LIQUIDITE products otherwise, restricted to
 *  the broker's allowed tickers when it has a list. */
export function selectableProducts(products: Product[], type: string, broker: Broker | null): Product[] {
  if (type === DEPOSIT_WITHDRAWAL_TYPE) return [];
  const allowed = broker?.allowed_tickers ?? null;
  const byType = type === 'Frais'
    ? products.filter((p) => p.category === 'Frais')
    : products.filter((p) => p.category !== 'Frais' && !isCashTicker(p.ticker));
  if (!allowed) return byType;
  const allowedSet = new Set(allowed);
  return byType.filter((p) => allowedSet.has(p.ticker));
}

/** A direct cash movement: a Cash product in the account's currency (e.g. LIQUIDITE.EURO on
 *  a EUR account). A forex position (JPYEUR=X on a EUR account) is not one. */
export const isCashDirectDeposit = (product: Product | null, broker: Broker | null): boolean =>
  product?.instrument_type === 'Cash' && product?.currency === broker?.currency;

/** Fields a deposit/withdrawal on `currency`'s wallet sets: its cash product, its currency,
 *  and the broker's contractual rate for a non-EUR wallet (typed in, never pre-filled). */
export const walletFields = (currency: string, prevRate: number) => ({
  ticker: cashTicker(currency), currency, exchange_rate: currency === 'EUR' ? 1.0 : prevRate,
});

/** Main wallet of the account `accountId` ('EUR' if it isn't listed). */
export const mainWalletOf = (brokers: Broker[], accountId: string): string =>
  brokers.find((a) => a.id === Number(accountId))?.currency ?? 'EUR';

/** Fields set when picking the ticker `value`. For a forex position (JPYEUR=X, USDEUR=X…),
 *  the held currency is the foreign one (JPY, USD), not the product's stored currency (EUR). */
export function tickerChangeFields(
  products: Product[], value: string, prev: Pick<FormState, 'exchange_rate' | 'unit_price'>,
): Pick<FormState, 'ticker' | 'currency' | 'exchange_rate' | 'unit_price'> {
  const product = products.find((p) => p.ticker === value) ?? null;
  const forexMatch = value.match(/^([A-Z]{3})[A-Z]{3}=X$/);
  const firstCurrency = forexMatch ? forexMatch[1] : (product?.currency ?? '');
  return {
    ticker: value,
    currency: firstCurrency,
    exchange_rate: firstCurrency === 'EUR' ? 1.0 : prev.exchange_rate,
    unit_price: product?.instrument_type === 'Cash' ? 1.0 : prev.unit_price,
  };
}

// ── Submit ──────────────────────────────────────────────────────────────────

export interface SignedQuantityInput {
  type: string;
  direction: Direction;
  isCashDirectDeposit: boolean;
  flatFee: boolean;
  operationType: OperationType;
  quantity: number;
}

/** Stored quantity sign: a deposit/withdrawal or direct cash movement follows the direction
 *  toggle; Frais is always negative (-1 for a flat fee); Revenu always positive; Actif
 *  follows Buy/Sell/Grant (Buy and Grant negative); any other type is sent as typed. */
export function signedQuantity(input: SignedQuantityInput): number {
  const { type, direction, flatFee, operationType, quantity } = input;
  const abs = Math.abs(quantity);
  if (type === DEPOSIT_WITHDRAWAL_TYPE || input.isCashDirectDeposit) {
    return direction === 'deposit' ? abs : -abs;
  }
  if (type === 'Frais') return flatFee ? -1 : -abs;
  if (type === 'Revenu') return abs;
  if (type === 'Actif') return operationType === 'sell' ? abs : -abs;
  return quantity;
}

/** Achat/Vente/Attribution, only for a real financial instrument (not a direct cash
 *  movement or a deposit/withdrawal, which use the direction toggle). */
export function operationFor(type: string, cashDirect: boolean, operationType: OperationType): string | undefined {
  if (type !== 'Actif' || cashDirect) return undefined;
  return operationType === 'sell' ? 'Vente' : operationType === 'grant' ? 'Attribution' : 'Achat';
}

/** Fee lines to send. undefined (fees left as they are) for a fractional execution or when
 *  the form could not load the fees (sending none would delete them). A grant never carries
 *  fees, and other non-trade types have none to send. */
export function feesForSubmit(
  form: FormState, operationType: OperationType, editingTx: Transaction | null, linkedFees: Transaction[] | undefined,
): FeeLinePayload[] | undefined {
  if (editingTx?.fractional_parent_id || linkedFees === undefined) return undefined;
  const feesApply = form.type === DEPOSIT_WITHDRAWAL_TYPE || (form.type === 'Actif' && operationType !== 'grant');
  return feesApply ? feeLinesPayload(form.fees) : [];
}

/** Extra executions of a new fractional order, signed like the main one; a row without its
 *  own rate uses the order's. */
export function additionalExecutionsPayload(form: FormState, operationType: OperationType, isEditing: boolean): ExecutionRow[] {
  if (form.type !== 'Actif' || !form.fractional_order || isEditing) return [];
  return form.additional_executions.map((e) => ({
    date: e.date,
    quantity: operationType === 'sell' ? Math.abs(e.quantity) : -Math.abs(e.quantity),
    unit_price: e.unit_price,
    exchange_rate: executionRate(e, form.exchange_rate),
  }));
}
