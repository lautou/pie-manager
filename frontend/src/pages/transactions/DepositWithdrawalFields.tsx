// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormGroup, FormSelect, FormSelectOption } from '@patternfly/react-core';
import FrDatePicker from '../../components/FrDatePicker';
import FeeLinesEditor from '../../components/FeeLinesEditor';
import { parseNumericInput } from '../../utils/numericInput';
import { cashTicker } from '../../utils/transactionConstants';
import type { TransactionFormApi } from './types';

type DepositWalletFieldsProps = Pick<TransactionFormApi, 'form' | 'setField' | 'wallets' | 'handleWalletChange'> & {
  ecbRateButton: ReactNode;
};

/** Dépôt/Retrait: no ticker dropdown; the wallet (one per currency the account holds,
 *  issue #186) decides the cash product and the currency. */
export function DepositWalletFields({ form, setField, wallets, handleWalletChange, ecbRateButton }: DepositWalletFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <FormGroup label={t('transactions.fields.wallet')} isRequired fieldId="tx-depot-currency" style={{ marginBottom: '1rem' }}>
        <FormSelect
          id="tx-depot-currency"
          value={form.currency}
          onChange={handleWalletChange}
          aria-label={t('transactions.fields.wallet')}
          isDisabled={wallets.length < 2}
          style={{ width: '100%' }}
        >
          {wallets.map((c) => (
            <FormSelectOption key={c} value={c} label={`${cashTicker(c)} — ${t('transactions.walletLabel', { currency: c })}`} />
          ))}
        </FormSelect>
      </FormGroup>
      {form.currency !== 'EUR' && (
        <FormGroup label={t('transactions.fields.exchangeRate')} isRequired fieldId="tx-depot-exchange" style={{ marginBottom: '1rem' }}>
          <input
            id="tx-depot-exchange"
            type="number"
            min={0}
            step={0.0001}
            value={form.exchange_rate}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setField('exchange_rate', parseNumericInput(e.target.value))}
            style={{ width: '140px', padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
          />
          {ecbRateButton}
        </FormGroup>
      )}
      <FormGroup label={t('transactions.fields.date')} isRequired fieldId="tx-depot-date" style={{ marginBottom: '1rem' }}>
        <FrDatePicker
          id="tx-depot-date"
          value={form.date}
          onChange={(iso) => setField('date', iso)}
        />
      </FormGroup>
    </>
  );
}

type DepositAmountFieldProps = Pick<
  TransactionFormApi,
  'form' | 'setField' | 'setFees' | 'feeProducts' | 'products' | 'direction' | 'setDirection' | 'selectedAccount' | 'monthWithdrawals'
>;

/** Dépôt/Retrait: simplified amount field, deposit/withdrawal toggle and linked fees. */
export function DepositAmountField({
  form, setField, setFees, feeProducts, products, direction, setDirection, selectedAccount, monthWithdrawals,
}: DepositAmountFieldProps) {
  const { t } = useTranslation();
  return (
    <FormGroup label={t('transactions.fields.amount', { currency: form.currency })} isRequired fieldId="tx-depot-montant" style={{ marginBottom: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <Button variant={direction === 'deposit' ? 'primary' : 'control'} size="sm"
          onClick={() => setDirection('deposit')}>{t('transactions.direction.deposit')}</Button>
        <Button variant={direction === 'withdrawal' ? 'primary' : 'control'} size="sm"
          onClick={() => setDirection('withdrawal')}>{t('transactions.direction.withdrawal')}</Button>
      </div>
      <input
        id="tx-depot-montant"
        type="number" min={0} step={0.01}
        value={form.quantity}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setField('quantity', parseNumericInput(e.target.value))}
        style={{ width: '160px', padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
      />
      {/* Linked fees — a withdrawal's broker fee is auto-filled on the EUR courtage line */}
      <div style={{ marginTop: '0.75rem' }}>
        <FeeLinesEditor lines={form.fees} onChange={setFees} feeProducts={feeProducts}
          products={products} exchangeRate={form.exchange_rate} />
      </div>
      {direction === 'withdrawal' && selectedAccount?.withdrawal_first_free && (
        <div style={{ fontSize: '0.78rem', color: '#0066CC', marginTop: '0.25rem' }}>
          {monthWithdrawals.filter(tx => tx.quantity < 0).length === 0
            ? t('transactions.firstWithdrawalFree')
            /* v8 ignore next -- @preserve */
            : t('transactions.subsequentWithdrawal')
          }
        </div>
      )}
    </FormGroup>
  );
}
