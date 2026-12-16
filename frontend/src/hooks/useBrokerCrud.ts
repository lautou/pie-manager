// SPDX-License-Identifier: AGPL-3.0-or-later
// Extracted from GlobalConfigPage.tsx's CommissionManager (~408-line function mixing broker
// CRUD, commission-tier editing, FX editing, and a ticker allow-list widget) — this hook owns
// just the "new/edit/delete broker" modal state and handlers. See useCommissionEditor.ts for
// the sibling per-row commission/tickers/FX editing state. Zero JSX changes: the component
// still renders the exact same markup, driven by this hook's return value (mirrors
// useTransactionForm.ts's own extraction of TransactionsPage.tsx's TransactionModal).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createBrokerAPI, updateBrokerAPI, deleteBrokerAPI, updateBrokerPortfoliosAPI, updateBrokerDefaultFeesAPI } from '../api/queries';
import type { Broker, User } from '../types';
import { extractApiErrorMessage } from '../utils/errors';

interface BrokerForm {
  portfolio_ids: number[];
  name: string;
  currency: string;
  // Other currencies held in cash, typed as a list of codes ("USD, GBP"), issue #186
  cash_currencies: string;
  color: string;
  is_cto: boolean;
  // Fee products offered as empty fee lines on a new trade for this broker (issue #173).
  default_fee_tickers: string[];
}

// "usd, gbp;CHF" → ['USD', 'GBP', 'CHF']: the backend validates each code and dedupes.
export const parseCurrencyList = (text: string): string[] =>
  text.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);

export function useBrokerCrud(portfolios: User[]) {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const [brokerModal, setBrokerModal] = useState<'new' | 'edit' | null>(null);
  const [brokerForm, setBrokerForm] = useState<BrokerForm>({ portfolio_ids: [], name: '', currency: 'EUR', cash_currencies: '', color: '#1890FF', is_cto: false, default_fee_tickers: [] });
  const [brokerSaving, setBrokerSaving] = useState(false);
  const [brokerError, setBrokerError] = useState('');
  const [brokerEditingId, setBrokerEditingId] = useState<number | null>(null);
  const [brokerDeleteTarget, setBrokerDeleteTarget] = useState<Broker | null>(null);
  const [isDeletingBroker, setIsDeletingBroker] = useState(false);
  const [deleteBrokerError, setDeleteBrokerError] = useState<string | null>(null);

  const openNewBroker = () => {
    setBrokerForm({ portfolio_ids: portfolios.map(p => p.id), name: '', currency: 'EUR', cash_currencies: '', color: '#1890FF', is_cto: false, default_fee_tickers: [] });
    setBrokerError(''); setBrokerModal('new');
  };
  const openEditBroker = (acc: Broker) => {
    setBrokerForm({ portfolio_ids: acc.portfolio_ids, name: acc.name, currency: acc.currency ?? 'EUR', cash_currencies: (acc.cash_currencies ?? []).join(', '), color: acc.color ?? '#1890FF', is_cto: acc.is_cto, default_fee_tickers: acc.default_fee_tickers ?? [] });
    setBrokerError(''); setBrokerEditingId(acc.id); setBrokerModal('edit');
  };
  const closeBrokerModal = () => { setBrokerModal(null); setBrokerEditingId(null); setBrokerError(''); };
  const toggleBrokerPortfolio = (pid: number) => setBrokerForm(f => ({
    ...f, portfolio_ids: f.portfolio_ids.includes(pid) ? f.portfolio_ids.filter(x => x !== pid) : [...f.portfolio_ids, pid],
  }));
  const toggleDefaultFee = (ticker: string) => setBrokerForm(f => ({
    ...f, default_fee_tickers: f.default_fee_tickers.includes(ticker)
      ? f.default_fee_tickers.filter(x => x !== ticker) : [...f.default_fee_tickers, ticker],
  }));
  const handleSaveBroker = async () => {
    if (!brokerForm.name.trim()) { setBrokerError(t('pools.nameRequired')); return; }
    setBrokerSaving(true); setBrokerError('');
    const currency = brokerForm.currency.toUpperCase();
    const cash_currencies = parseCurrencyList(brokerForm.cash_currencies);
    try {
      if (brokerModal === 'new') {
        const created = await createBrokerAPI({ name: brokerForm.name.trim(), currency, cash_currencies, color: brokerForm.color, is_cto: brokerForm.is_cto, portfolio_ids: brokerForm.portfolio_ids });
        if (brokerForm.default_fee_tickers.length > 0) {
          await updateBrokerDefaultFeesAPI(created.id, brokerForm.default_fee_tickers);
        }
      } else {
        /* v8 ignore next -- @preserve */
        if (brokerEditingId !== null) {
          // Changing the currencies is refused (400) while a removed wallet still holds cash
          // or transactions use it; the error shows in the modal.
          await updateBrokerAPI(brokerEditingId, { name: brokerForm.name.trim(), currency, cash_currencies, color: brokerForm.color, is_cto: brokerForm.is_cto });
          await updateBrokerPortfoliosAPI(brokerEditingId, brokerForm.portfolio_ids);
          await updateBrokerDefaultFeesAPI(brokerEditingId, brokerForm.default_fee_tickers);
        }
      }
      qc.invalidateQueries({ queryKey: ['brokers'] });
      // Wallets shown on the accounts summary and the dashboard follow the currencies.
      qc.invalidateQueries({ queryKey: ['accounts-summary'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      // is_cto decides which brokers count toward realized gains on the Tax page.
      qc.invalidateQueries({ queryKey: ['fiscal-current-year-pv'] });
      closeBrokerModal();
    } catch (e) { setBrokerError(extractApiErrorMessage(e, 'Erreur')); }
    finally { setBrokerSaving(false); }
  };
  const handleDeleteBroker = (acc: Broker) => {
    setBrokerDeleteTarget(acc);
  };
  const handleConfirmDeleteBroker = async () => {
    /* v8 ignore next -- @preserve */
    if (!brokerDeleteTarget) return;
    setIsDeletingBroker(true);
    try {
      await deleteBrokerAPI(brokerDeleteTarget.id);
      qc.invalidateQueries({ queryKey: ['brokers'] });
      setBrokerDeleteTarget(null);
      setDeleteBrokerError(null);
    } catch (e) { setDeleteBrokerError(extractApiErrorMessage(e, 'Impossible de supprimer')); }
    finally { setIsDeletingBroker(false); }
  };

  return {
    brokerModal, brokerForm, setBrokerForm, brokerSaving, brokerError,
    brokerEditingId, brokerDeleteTarget, setBrokerDeleteTarget, isDeletingBroker,
    deleteBrokerError,
    openNewBroker, openEditBroker, closeBrokerModal, toggleBrokerPortfolio, toggleDefaultFee,
    handleSaveBroker, handleDeleteBroker, handleConfirmDeleteBroker,
  };
}
