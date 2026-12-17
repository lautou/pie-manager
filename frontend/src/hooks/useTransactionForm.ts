// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, useMemo, useEffect, useEffectEvent, useCallback } from 'react';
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
import { resolveTtfRate } from '../utils/commission';
import { localDateStr } from '../utils/format';
import { cashTicker, brokerWallets } from '../utils/transactionConstants';
import { extractApiErrorMessage } from '../utils/errors';
import {
  type FeeLine, COURTAGE_FEE_TICKER, TTF_FEE_TICKER, setFeeAmount, eligibleFeeProducts,
} from '../utils/feeLines';
import {
  type FormState, type OperationType, type Direction,
  DEPOSIT_WITHDRAWAL_TYPE, MONTHLY_LIMIT_FX_TICKER, emptyForm,
  formFromTransaction, initialOperationType, editDirection,
  tradeDefaultFees, estimateTradeFees, cashMovements, withdrawalFeeAutoFill, clearsWithdrawalFee,
  isMonthlyLimitFx, monthlyLimitFxFeeAutoFill,
  selectableProducts, isCashDirectDeposit as isCashDirectDepositFor, walletFields, mainWalletOf,
  tickerChangeFields, signedQuantity, operationFor, feesForSubmit, additionalExecutionsPayload,
} from '../utils/transactionFormRules';

// The form's types and constructors live with its rules; re-exported for existing importers.
export type { ExecutionRow, FormState } from '../utils/transactionFormRules';
export { emptyForm, defaultExecRow } from '../utils/transactionFormRules';

// One shared empty list while this month's transactions load. A `= []` default would be a new
// array on every render, re-triggering the withdrawal and FX fee auto-fills each time and
// overwriting a fee the user types before the data arrives.
const NOT_LOADED: Transaction[] = [];

// All non-JSX state, effects, and handlers backing TransactionModal
// (frontend/src/pages/transactions/TransactionModal.tsx) — extracted so the modal's own
// function only deals with markup, not the form logic driving it. The business rules each
// effect and handler applies are pure functions in utils/transactionFormRules.ts.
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
  const [direction, setDirection] = useState<Direction>('deposit');

  // Achat/Vente/Attribution toggle for Actif type — user enters absolute quantity, sign applied on submit
  const [operationType, setOperationType] = useState<OperationType>(() => initialOperationType(editingTx));

  const [form, setForm] = useState<FormState>(() =>
    editingTx ? formFromTransaction(editingTx, linkedFees) : emptyForm());

  const [error, setError] = useState<string | null>(null);

  // Sets one fee line's amount (adding the line if needed), without re-rendering when
  // nothing changes — some callers run from effects that fire on every render.
  const applyFeeAmount = useCallback((ticker: string, amount: number) => {
    setForm((prev) => {
      const fees = setFeeAmount(prev.fees, ticker, amount);
      return fees === prev.fees ? prev : { ...prev, fees };
    });
  }, []);

  // Each auto-fill below is an effect whose dependency array lists exactly what triggers it;
  // every other value it needs is read through an effect event (useEffectEvent), so a list
  // refetching (accounts, products, linked fees) never re-runs it and overwrites the user's
  // input. Adding a value to a dependency array changes when that effect fires.

  // Reset the form when the modal opens or the edited transaction changes. Reads the
  // accounts/products/linked fees as they are then.
  const resetForm = useEffectEvent((tx: Transaction | null) => {
    setError(null);
    if (tx) {
      const product = products.find((p) => p.ticker === tx.ticker);
      const account = accounts.find((a) => a.id === tx.account_id);
      setDirection(editDirection(tx, product, account));
      setOperationType(initialOperationType(tx));
      setForm(formFromTransaction(tx, linkedFees));
    } else {
      setDirection('deposit');
      setOperationType('buy');
      setForm(emptyForm());
    }
  });
  // TransactionsPage only mounts the modal while it is open, so isOpen is always true here and
  // needs no guard; it stays a trigger so the reset fires exactly as before if it ever changes.
  useEffect(() => { resetForm(editingTx); }, [isOpen, editingTx]);

  // Auto-compute courtage + TTF on total amount (all executions combined)
  const { data: ttfSetting } = useSystemSetting('ttf_rate');
  const ttfRate = resolveTtfRate(ttfSetting?.value);

  // Do not recalculate in edit mode (fees are managed via initFees)
  // and never for a fractional sibling (it has no fees of its own)
  const isFractionalTx = isEditing && !!editingTx?.fractional_parent_id;
  // A new trade starts from the broker's default fee lines (amounts to fill in). Declared
  // before the estimate below so the estimate fills those lines rather than being wiped.
  // Triggers: the account and the type. Reads the accounts and edit mode as they are then.
  const applyDefaultFees = useEffectEvent((accountId: string, type: string) => {
    const broker = accounts.find((a) => a.id === Number(accountId)) ?? null;
    const fees = tradeDefaultFees(isEditing, type, broker);
    if (fees) setForm((prev) => ({ ...prev, fees }));
  });
  useEffect(() => { applyDefaultFees(form.account_id, form.type); }, [form.account_id, form.type]);

  // Courtage/TTF estimate, all executions combined. Triggers: the trade's amount fields,
  // operation type, account, type and ticker. Reads the accounts, products, TTF rate and
  // edit mode as they are then (none of them re-estimates on its own).
  const estimateFees = useEffectEvent((trade: Pick<FormState,
    'quantity' | 'unit_price' | 'exchange_rate' | 'account_id' | 'type' | 'ticker' | 'additional_executions'
  >, opType: OperationType) => {
    if (isEditing || isFractionalTx) return;
    const estimate = estimateTradeFees({
      quantity: trade.quantity, unitPrice: trade.unit_price, exchangeRate: trade.exchange_rate,
      operationType: opType, type: trade.type,
      additionalExecutions: trade.additional_executions,
      broker: accounts.find((a) => a.id === Number(trade.account_id)),
      product: products.find((p) => p.ticker === trade.ticker),
      ttfRate,
    });
    if (!estimate) return;
    // Only the EUR courtage/TTF lines are ever estimated; a fee in another currency is
    // always typed as the broker shows it.
    applyFeeAmount(COURTAGE_FEE_TICKER, estimate.courtage);
    applyFeeAmount(TTF_FEE_TICKER, estimate.ttf);
  });
  const { quantity, unit_price, exchange_rate, account_id, type, ticker, additional_executions } = form;
  useEffect(() => {
    estimateFees(
      { quantity, unit_price, exchange_rate, account_id, type, ticker, additional_executions }, operationType);
  }, [quantity, unit_price, exchange_rate, operationType, account_id, type, ticker, additional_executions]);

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
  const isRetrait = form.type === DEPOSIT_WITHDRAWAL_TYPE && direction === 'withdrawal';
  const { data: monthAccountTxs = NOT_LOADED } = useTransactions(
    portfolioId,
    { account_id: form.account_id ? Number(form.account_id) : undefined, date_from: currentMonthStart },
    { enabled: isRetrait && !!form.account_id }
  );
  const monthWithdrawals = useMemo(() => cashMovements(monthAccountTxs), [monthAccountTxs]);

  // Auto-fill retrait fee when conditions change
  // Never in edit mode: a recorded fee is what the broker charged, and this month's
  // withdrawal count says nothing about an older withdrawal.
  // Triggers: the withdrawal flag, the account id, this month's withdrawals (async data; the
  // shared NOT_LOADED list until they load) and the selected account object (a new object
  // whenever the accounts refetch). Reads edit mode and the wallets as they are then.
  const fillWithdrawalFee = useEffectEvent((
    isWithdrawal: boolean, accountId: string, monthCashMovements: Transaction[], broker: typeof selectedAccount,
  ) => {
    const fee = withdrawalFeeAutoFill({
      isEditing, isWithdrawal, broker, accountId, monthCashMovements, wallets,
    });
    if (fee !== null) applyFeeAmount(COURTAGE_FEE_TICKER, fee);
  });
  useEffect(() => {
    fillWithdrawalFee(isRetrait, form.account_id, monthWithdrawals, selectedAccount);
  }, [isRetrait, form.account_id, monthWithdrawals, selectedAccount]);

  // Switching a new withdrawal back to a deposit drops the auto-filled withdrawal fee.
  // Trigger: the direction only (the toggle lives in child components, which call
  // setDirection directly). Reads edit mode and the type as they are then.
  const clearWithdrawalFee = useEffectEvent((dir: Direction) => {
    if (clearsWithdrawalFee(isEditing, form.type, dir)) applyFeeAmount(COURTAGE_FEE_TICKER, 0);
  });
  useEffect(() => { clearWithdrawalFee(direction); }, [direction]);

  // Generic monthly-limit FX: any account with monthly_free_eur set + forex ticker
  const isRevolutFX = isMonthlyLimitFx(selectedAccount, form.ticker);
  const { data: monthFXTxs = NOT_LOADED } = useTransactions(
    portfolioId,
    { account_id: form.account_id ? Number(form.account_id) : undefined,
      ticker: MONTHLY_LIMIT_FX_TICKER, date_from: currentMonthStart },
    { enabled: isRevolutFX && !!form.account_id }
  );

  // Auto-fill Revolut FX commission
  // Never in edit mode: re-saving must keep the recorded fee, and this month's FX volume
  // says nothing about an older conversion.
  // Triggers: the monthly-limit FX flag, the amount fields and this month's FX rows (async
  // data; the shared NOT_LOADED list until they load). Reads edit mode and the selected
  // account as they are then: an accounts refetch alone never re-fills it.
  const fillMonthlyLimitFxFee = useEffectEvent((
    isMonthlyLimitFx: boolean, qty: number, unitPrice: number, exchangeRate: number, monthFxTxs: Transaction[],
  ) => {
    const fee = monthlyLimitFxFeeAutoFill({
      isMonthlyLimitFx, isEditing, quantity: qty, unitPrice, exchangeRate,
      monthFxTxs, broker: selectedAccount, now: new Date(),
    });
    if (fee !== null) applyFeeAmount(COURTAGE_FEE_TICKER, fee);
  });
  useEffect(() => {
    fillMonthlyLimitFxFee(isRevolutFX, quantity, unit_price, exchange_rate, monthFXTxs);
  }, [isRevolutFX, quantity, unit_price, exchange_rate, monthFXTxs]);

  // Derived: products filtered by type and by account whitelist
  const filteredProducts = useMemo(
    () => selectableProducts(products, form.type, selectedAccount),
    [products, form.type, selectedAccount],
  );

  const isCash = selectedProduct?.instrument_type === 'Cash';
  // Show Deposit/Withdrawal toggle when the cash product's currency matches the
  // account currency — i.e. it's a direct account balance movement, not a
  // forex position (e.g. JPYEUR=X on an EUR account is NOT isCashDirectDeposit).
  const isCashDirectDeposit = isCashDirectDepositFor(selectedProduct, selectedAccount);
  const isEurCurrency = form.currency === 'EUR';
  // Devise locked when a product with a known currency is selected
  const isCurrencyLocked = !!selectedProduct?.currency;

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleTypeChange = (_event: React.FormEvent, value: string) => {
    if (value === DEPOSIT_WITHDRAWAL_TYPE) {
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
    setDirection('deposit');
    setForm((prev) => ({ ...prev, ...tickerChangeFields(products, value, prev) }));
  };

  // Changing account resets the product; a deposit/withdrawal moves to the new account's
  // main wallet.
  const handleAccountChange = (_event: React.FormEvent, value: string) => {
    const mainWallet = mainWalletOf(accounts, value);
    setForm((prev) => prev.type === DEPOSIT_WITHDRAWAL_TYPE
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
      const isDepotRetraitType = form.type === DEPOSIT_WITHDRAWAL_TYPE;
      const payload = {
        portfolio_id: Number(portfolioId),
        account_id: Number(form.account_id),
        date: form.date,
        type: isDepotRetraitType ? 'Actif' : form.type,
        ticker: isDepotRetraitType ? cashTicker(form.currency) : form.ticker,
        currency: form.currency,
        exchange_rate: form.exchange_rate,
        quantity: signedQuantity({
          type: form.type, direction, isCashDirectDeposit, flatFee, operationType, quantity: form.quantity,
        }),
        unit_price: isDepotRetraitType ? 1.0 : form.unit_price,
        linked_transaction_id: form.linked_transaction_id,
        operation: operationFor(form.type, isCashDirectDeposit, operationType),
        fees: feesForSubmit(form, operationType, editingTx, linkedFees),
        additional_executions: additionalExecutionsPayload(form, operationType, isEditing),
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
