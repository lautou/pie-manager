// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, useMemo, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useBrokers,
  useProducts,
  useTransactions,
  useCreateTransaction,
  useUpdateTransaction,
  useSystemSetting,
} from '../api/queries';
import type { Transaction } from '../types';
import { computeCommission, resolveTtfRate, isWeekendNewYork, computeMonthlyLimitFXCommission } from '../utils/commission';
import { localDateStr } from '../utils/format';
import { cashTicker, isCashTicker, brokerWallets } from '../utils/transactionConstants';
import { extractApiErrorMessage } from '../utils/errors';
import {
  type FeeLine, COURTAGE_FEE_TICKER, TTF_FEE_TICKER,
  setFeeAmount, feeLinesFromLinked, defaultFeeLines, feeLinesPayload, eligibleFeeProducts,
} from '../utils/feeLines';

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
  /* v8 ignore next -- @preserve */
  date: f.date || localDateStr(),
  quantity: 0,
  unit_price: f.unit_price,
  exchange_rate: f.exchange_rate,
});

// All non-JSX state, effects, and handlers backing TransactionModal
// (frontend/src/pages/transactions/TransactionModal.tsx) — extracted so the modal's own
// function only deals with markup, not the form logic driving it.
export function useTransactionForm(
  isOpen: boolean,
  portfolioId: string,
  editingTx: Transaction | null,
  linkedFees: Transaction[] | undefined,
  onClose: () => void,
) {
  const { t } = useTranslation();
  const { data: accounts = [] } = useBrokers(portfolioId);  // accounts = brokers for this portfolio
  const { data: products = [] } = useProducts();

  const createMutation = useCreateTransaction();
  const updateMutation = useUpdateTransaction();

  const isEditing = editingTx !== null;
  const mutation = isEditing ? updateMutation : createMutation;

  // For Frais type: "flatFee" = fixed amount (qty=-1, price=amount)
  // "per unit" = proportional (qty=N, price=unit_rate)
  // When editing, detect the convention from the existing transaction
  const [flatFee, setFlatFee] = useState<boolean>(() => {
    if (editingTx?.type === 'Frais') return editingTx.quantity === -1;
    return true; // default to flatFee for new Frais transactions
  });

  // Deposit/Withdrawal toggle: used when the selected product is a direct cash
  // account in the same currency as the brokerage account (e.g. LIQUIDITE.EURO
  // on a EUR account). Agnostic to currency — works for any cash product.
  const [direction, setDirection] = useState<'deposit' | 'withdrawal'>('deposit');

  // Achat/Vente/Attribution toggle for Actif type — user enters absolute quantity, sign applied on submit
  const [operationType, setOperationType] = useState<'buy' | 'sell' | 'grant'>(() => {
    /* v8 ignore next -- @preserve */
    if (editingTx?.operation === 'Attribution') return 'grant';
    /* v8 ignore next -- @preserve */
    return editingTx?.type === 'Actif' && !isCashTicker(editingTx.ticker) && (editingTx.quantity ?? 0) > 0 ? 'sell' : 'buy';
  });

  // Helper: is the editing tx a deposit/withdrawal (a LIQUIDITE.* Actif row, any currency)?
  const isDepotRetrait = (tx: Transaction | null) =>
    tx?.type === 'Actif' && !!tx?.ticker && isCashTicker(tx.ticker);

  const [form, setForm] = useState<FormState>(() => {
    if (editingTx) {
      return {
        date: editingTx.date,
        account_id: String(editingTx.account_id),
        type: isDepotRetrait(editingTx) ? 'Dépôt/Retrait' : editingTx.type,
        ticker: editingTx.ticker,
        currency: editingTx.currency,
        exchange_rate: editingTx.exchange_rate,
        quantity: Math.abs(editingTx.quantity),
        unit_price: editingTx.unit_price,
        linked_transaction_id: editingTx.linked_transaction_id,
        fees: feeLinesFromLinked(linkedFees ?? []),
        fractional_order: false,
        additional_executions: [],
      };
    }
    return emptyForm();
  });

  const [error, setError] = useState<string | null>(null);

  // Sets one fee line's amount (adding the line if needed), without re-rendering when
  // nothing changes — some callers run from effects that fire on every render.
  const applyFeeAmount = useCallback((ticker: string, amount: number) => {
    setForm((prev) => {
      const fees = setFeeAmount(prev.fees, ticker, amount);
      return fees === prev.fees ? prev : { ...prev, fees };
    });
  }, []);

  // Reset form whenever modal opens or editingTx changes
  useEffect(() => {
    /* v8 ignore next -- @preserve */
    if (!isOpen) return;
    setError(null);
    if (editingTx) {
      const product = products.find((p) => p.ticker === editingTx.ticker);
      const account = accounts.find((a) => a.id === editingTx.account_id);
      const isCashDirect = isDepotRetrait(editingTx)
        || (product?.instrument_type === 'Cash' && product?.currency === account?.currency);
      setDirection(isCashDirect && editingTx.quantity < 0 ? 'withdrawal' : 'deposit');
      setOperationType(
        editingTx.operation === 'Attribution' ? 'grant'
          : editingTx.type === 'Actif' && !isCashTicker(editingTx.ticker) && editingTx.quantity > 0 ? 'sell' : 'buy'
      );
      setForm({
        date: editingTx.date,
        account_id: String(editingTx.account_id),
        type: isDepotRetrait(editingTx) ? 'Dépôt/Retrait' : editingTx.type,
        ticker: editingTx.ticker,
        currency: editingTx.currency,
        exchange_rate: editingTx.exchange_rate,
        quantity: Math.abs(editingTx.quantity),
        unit_price: editingTx.unit_price,
        linked_transaction_id: editingTx.linked_transaction_id,
        fees: feeLinesFromLinked(linkedFees ?? []),
        fractional_order: false,
        additional_executions: [],
      });
    } else {
      setDirection('deposit');
      setOperationType('buy');
      setForm(emptyForm());
    }
  }, [isOpen, editingTx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-compute courtage + TTF on total amount (all executions combined)
  const { data: ttfSetting } = useSystemSetting('ttf_rate');
  const ttfRate = resolveTtfRate(ttfSetting?.value);

  const recomputeFees = useCallback((
    qty: number,
    price: number,
    rate: number,
    opType: 'buy' | 'sell' | 'grant',
    accId: string,
    type: string,
    ticker: string,
    extraExecs: ExecutionRow[],
  ) => {
    // A free share grant never incurs brokerage or TTF — skip auto-calculation
    // entirely so a manually-entered fair-value price doesn't produce a
    // spurious courtage estimate (the inputs stay locked at 0 either way).
    if (type !== 'Actif' || opType === 'grant') return;
    const firstAmount = Math.abs(qty * price * rate);
    const extraAmount = extraExecs.reduce(
      (sum, e) => sum + Math.abs(e.quantity * e.unit_price * rate), 0
    );
    const amount = firstAmount + extraAmount;
    if (amount === 0) return;
    const account = accounts.find((a) => a.id === Number(accId));
    const product = products.find((p) => p.ticker === ticker);
    const newCourtage = account?.commission_schedule
      ? Math.round(computeCommission(amount, account.commission_schedule) * 100) / 100
      : 0;
    const newTTF = opType === 'buy' && product?.is_ttf_eligible
      ? Math.round(amount * ttfRate * 100) / 100
      : 0;
    // Only the EUR courtage/TTF lines are ever estimated; a fee in another currency is
    // always typed as the broker shows it.
    applyFeeAmount(COURTAGE_FEE_TICKER, newCourtage);
    applyFeeAmount(TTF_FEE_TICKER, newTTF);
  }, [accounts, products, applyFeeAmount, ttfRate]);

  // Do not recalculate in edit mode (fees are managed via initFees)
  // and never for a fractional sibling (it has no fees of its own)
  const isFractionalTx = isEditing && !!editingTx?.fractional_parent_id;
  // A new trade starts from the broker's default fee lines (amounts to fill in). Declared
  // before the estimate below so the estimate fills those lines rather than being wiped.
  useEffect(() => {
    if (isEditing || form.type !== 'Actif') return;
    const broker = accounts.find((a) => a.id === Number(form.account_id)) ?? null;
    setForm((prev) => ({ ...prev, fees: defaultFeeLines(broker) }));
  }, [form.account_id, form.type]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isEditing || isFractionalTx) return;
    recomputeFees(form.quantity, form.unit_price, form.exchange_rate,
      operationType, form.account_id, form.type, form.ticker, form.additional_executions);
  }, [form.quantity, form.unit_price, form.exchange_rate, operationType,
      form.account_id, form.type, form.ticker, form.additional_executions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selected product and account info — declared early (used by fees and filteredProducts)
  const selectedProduct = useMemo(
    () => products.find((p) => p.ticker === form.ticker) ?? null,
    [products, form.ticker]
  );
  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === Number(form.account_id)) ?? null,
    [accounts, form.account_id]
  );

  // Wallets of the selected account: a deposit/withdrawal moves one of them (issue #186).
  const wallets = useMemo(() => (selectedAccount ? brokerWallets(selectedAccount) : ['EUR']), [selectedAccount]);

  // Auto-detect withdrawal fee: this month's withdrawals on the account, from every wallet
  // (the broker counts withdrawals, whatever their currency; decision 21 of issue #186).
  const currentMonthStart = localDateStr().slice(0, 7) + '-01';
  const isRetrait = form.type === 'Dépôt/Retrait' && direction === 'withdrawal';
  const { data: monthAccountTxs = [] } = useTransactions(
    portfolioId,
    { account_id: form.account_id ? Number(form.account_id) : undefined, date_from: currentMonthStart },
    { enabled: isRetrait && !!form.account_id }
  );
  const monthWithdrawals = useMemo(
    () => monthAccountTxs.filter((tx) => tx.type === 'Actif' && isCashTicker(tx.ticker)),
    [monthAccountTxs],
  );

  // Auto-fill retrait fee when conditions change
  // Never in edit mode: a recorded fee is what the broker charged, and this month's
  // withdrawal count says nothing about an older withdrawal.
  useEffect(() => {
    if (isEditing || !isRetrait || !selectedAccount) return;
    /* v8 ignore next -- @preserve */
    const feeStd = selectedAccount.withdrawal_fee_eur;
    /* v8 ignore next -- @preserve */
    const firstFree = selectedAccount.withdrawal_first_free;
    /* v8 ignore next -- @preserve */
    const withdrawalsThisMonth = monthWithdrawals.filter(
    /* v8 ignore next -- @preserve */
      tx => tx.account_id === Number(form.account_id) && tx.quantity < 0
    ).length;
    const fee = firstFree && withdrawalsThisMonth === 0 ? 0 : feeStd;
    // The fee is a EUR amount: proposed only when the account holds EUR cash to pay it from.
    if (wallets.includes('EUR')) applyFeeAmount(COURTAGE_FEE_TICKER, fee);
  }, [isRetrait, form.account_id, monthWithdrawals, selectedAccount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Switching a new withdrawal back to a deposit drops the auto-filled withdrawal fee.
  useEffect(() => {
    if (isEditing || form.type !== 'Dépôt/Retrait' || direction !== 'deposit') return;
    applyFeeAmount(COURTAGE_FEE_TICKER, 0);
  }, [direction]); // eslint-disable-line react-hooks/exhaustive-deps

  // Generic monthly-limit FX: any account with monthly_free_eur set + forex ticker
  const isRevolutFX = (selectedAccount?.monthly_free_eur ?? null) !== null && form.ticker === 'JPYEUR=X';
  const { data: monthFXTxs = [] } = useTransactions(
    portfolioId,
    { account_id: form.account_id ? Number(form.account_id) : undefined,
      ticker: 'JPYEUR=X', date_from: currentMonthStart },
    { enabled: isRevolutFX && !!form.account_id }
  );

  // Auto-fill Revolut FX commission
  useEffect(() => {
    // Never in edit mode: re-saving must keep the recorded fee, and this month's FX volume
    // says nothing about an older conversion.
    if (!isRevolutFX || isEditing) return;
    /* v8 ignore next -- @preserve */
    const amount = Math.abs(form.quantity * form.unit_price * form.exchange_rate);
    /* v8 ignore next -- @preserve */
    if (amount === 0) return;
    // Previous volume this month (a new transaction, so none of it is this one)
    /* v8 ignore next -- @preserve */
    const prevVolume = monthFXTxs
    /* v8 ignore next -- @preserve */
      .reduce((sum, tx) => sum + Math.abs(tx.total_amount_eur), 0);
    /* v8 ignore next -- @preserve */
    const weekend = isWeekendNewYork();
    /* v8 ignore next -- @preserve */
    const fee = computeMonthlyLimitFXCommission(
    /* v8 ignore next -- @preserve */
      amount, prevVolume, weekend,
    /* v8 ignore next -- @preserve */
      selectedAccount?.monthly_free_eur ?? 0,
    /* v8 ignore next -- @preserve */
      selectedAccount?.above_monthly_rate ?? 0.01,
    /* v8 ignore next -- @preserve */
      selectedAccount?.weekend_rate ?? null,
    );
    /* v8 ignore next -- @preserve */
    applyFeeAmount(COURTAGE_FEE_TICKER, fee);
  }, [isRevolutFX, form.quantity, form.unit_price, form.exchange_rate, monthFXTxs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Derived: products filtered by type and by account whitelist
  const filteredProducts = useMemo(() => {
    if (form.type === 'Dépôt/Retrait') return []; // ticker auto-set, no dropdown needed
    const allowed = selectedAccount?.allowed_tickers ?? null;
    const byType = form.type === 'Frais'
      ? products.filter((p) => p.category === 'Frais')
      : products.filter((p) => p.category !== 'Frais' && !isCashTicker(p.ticker));
    if (!allowed) return byType;
    const allowedSet = new Set(allowed);
    return byType.filter((p) => allowedSet.has(p.ticker));
  }, [products, form.type, selectedAccount]);

  const isCash = selectedProduct?.instrument_type === 'Cash';
  // Show Deposit/Withdrawal toggle when the cash product's currency matches the
  // account currency — i.e. it's a direct account balance movement, not a
  // forex position (e.g. JPYEUR=X on an EUR account is NOT isCashDirectDeposit).
  const isCashDirectDeposit = isCash && selectedProduct?.currency === selectedAccount?.currency;
  const isEurCurrency = form.currency === 'EUR';
  // Devise locked when a product with a known currency is selected
  const isCurrencyLocked = !!selectedProduct?.currency;

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  // A deposit/withdrawal targets one wallet: its cash product, in its currency, at the
  // broker's contractual rate for a non-EUR wallet (typed in, never pre-filled).
  const walletFields = (currency: string, prevRate: number) => ({
    ticker: cashTicker(currency), currency, exchange_rate: currency === 'EUR' ? 1.0 : prevRate,
  });

  const handleTypeChange = (_event: React.FormEvent, value: string) => {
    if (value === 'Dépôt/Retrait') {
      setDirection('deposit');
      setForm((prev) => ({
        ...prev, type: value, ...walletFields(wallets[0], prev.exchange_rate),
        unit_price: 1.0, fees: [],
      }));
    } else {
      setForm((prev) => ({ ...prev, type: value, ticker: '', currency: '', unit_price: 0, fees: [] }));
      if (value === 'Frais') setFlatFee(true);
      if (value === 'Actif') setOperationType('buy');
    }
  };

  const handleTickerChange = (_event: React.FormEvent, value: string) => {
    /* v8 ignore next -- @preserve */
    const product = products.find((p) => p.ticker === value) ?? null;
    // For forex positions (JPYEUR=X, USDEUR=X…), the held currency is the foreign
    // one (JPY, USD), not the product's stored currency (EUR).
    const forexMatch = value.match(/^([A-Z]{3})[A-Z]{3}=X$/);
    /* v8 ignore next -- @preserve */
    const firstCurrency = forexMatch ? forexMatch[1] : (product?.currency ?? '');
    setDirection('deposit');
    setForm((prev) => ({
      ...prev,
      ticker: value,
      currency: firstCurrency,
      exchange_rate: firstCurrency === 'EUR' ? 1.0 : prev.exchange_rate,
      unit_price: product?.instrument_type === 'Cash' ? 1.0 : prev.unit_price,
    }));
  };

  // Changing account resets the product; a deposit/withdrawal moves to the new account's
  // main wallet.
  const handleAccountChange = (_event: React.FormEvent, value: string) => {
    // The select only offers listed accounts, so the lookup always succeeds.
    /* v8 ignore next -- @preserve */
    const mainWallet = accounts.find((a) => a.id === Number(value))?.currency ?? 'EUR';
    setForm((prev) => prev.type === 'Dépôt/Retrait'
      ? { ...prev, account_id: value, ...walletFields(mainWallet, prev.exchange_rate) }
      : { ...prev, account_id: value, ticker: '', currency: '' });
  };

  const handleWalletChange = (_event: React.FormEvent, value: string) => {
    setForm((prev) => ({ ...prev, ...walletFields(value, prev.exchange_rate), fees: [] }));
  };

  const handleCurrencyChange = (_event: React.FormEvent<HTMLInputElement>, value: string) => {
    setForm((prev) => ({
      ...prev,
      currency: value,
      exchange_rate: value === 'EUR' ? 1.0 : prev.exchange_rate,
    }));
  };

  const handleSubmit = async () => {
    setError(null);
    try {
      // Deposit/Withdrawal (direct cash) → sign driven by direction toggle
      // Frais  → quantity always negative
      // Revenu → quantity always positive
      // Actif  → sign determined by Buy/Sell/Grant toggle (Buy and Grant both negative)
      // Forex Cash → user controls sign (inverted convention)
      const isDepotRetraitType = form.type === 'Dépôt/Retrait';
      const normalizedQty = isDepotRetraitType
        ? (direction === 'deposit'
            ? Math.abs(form.quantity)
            /* v8 ignore next -- @preserve */
            : -Math.abs(form.quantity))
        /* v8 ignore start -- @preserve */
        : isCashDirectDeposit
        ? (direction === 'deposit'
            ? Math.abs(form.quantity)
            : -Math.abs(form.quantity))
        /* v8 ignore stop -- @preserve */
        : form.type === 'Frais'
          ? flatFee
            ? -1
            : -Math.abs(form.quantity)
          : form.type === 'Revenu'
          ? Math.abs(form.quantity)
          : form.type === 'Actif'
          ? (operationType === 'sell' ? Math.abs(form.quantity) : -Math.abs(form.quantity))
          : /* v8 ignore next -- @preserve */ form.quantity;

      const dbType = isDepotRetraitType ? 'Actif' : form.type;
      const feesApply = isDepotRetraitType || (form.type === 'Actif' && operationType !== 'grant');
      const dbTicker = isDepotRetraitType ? cashTicker(form.currency) : form.ticker;
      // Achat/Vente/Attribution only applies to real financial instruments (not
      // cash direct movements or Dépôt/Retrait, which use the direction toggle)
      const operation = form.type === 'Actif' && !isCashDirectDeposit
        ? (operationType === 'sell' ? 'Vente' : operationType === 'grant' ? 'Attribution' : 'Achat')
        : undefined;

      const payload = {
        portfolio_id: Number(portfolioId),
        account_id: Number(form.account_id),
        date: form.date,
        type: dbType,
        ticker: dbTicker,
        currency: form.currency,
        exchange_rate: form.exchange_rate,
        quantity: normalizedQty,
        unit_price: isDepotRetraitType ? 1.0 : form.unit_price,
        linked_transaction_id: form.linked_transaction_id,
        operation,
        // Fractional executions: omitted, so their fees are left as they are; same when the
        // form could not load the fees (sending none would delete them). A grant never
        // carries fees; other non-trade types have none to send.
        fees: editingTx?.fractional_parent_id || linkedFees === undefined ? undefined
          : feesApply ? feeLinesPayload(form.fees) : [],
        additional_executions: form.type === 'Actif' && form.fractional_order && !isEditing
          ? form.additional_executions.map(e => ({
              date: e.date,
              quantity: operationType === 'sell' ? Math.abs(e.quantity) : -Math.abs(e.quantity),
              unit_price: e.unit_price,
              /* v8 ignore next -- @preserve */
              exchange_rate: e.exchange_rate || form.exchange_rate,
            }))
          : [],
      };
      if (isEditing && editingTx) {
        await updateMutation.mutateAsync({ id: editingTx.id, ...payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
      onClose();
    } catch (err) {
      setError(
        extractApiErrorMessage(err, t('error.generic'))
      );
    }
  };

  const isLoading = mutation.isPending;

  // Fee lines can use EUR products or products in the transaction's own currency.
  const feeProducts = useMemo(() => eligibleFeeProducts(products, form.currency), [products, form.currency]);
  const setFees = (fees: FeeLine[]) => setForm((prev) => ({ ...prev, fees }));

  return {
    form, setForm, setField, error, isEditing, isLoading,
    accounts, selectedAccount, wallets, filteredProducts, products, feeProducts, setFees,
    flatFee, setFlatFee,
    direction, setDirection,
    operationType, setOperationType,
    isCash, isCashDirectDeposit, isEurCurrency, isCurrencyLocked, isRevolutFX,
    monthWithdrawals, monthFXTxs,
    handleTypeChange, handleTickerChange, handleCurrencyChange, handleAccountChange, handleWalletChange,
    handleSubmit,
  };
}
