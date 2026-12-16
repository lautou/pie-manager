// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormGroup, FormSelect, FormSelectOption, Switch, TextInput } from '@patternfly/react-core';
import FrDatePicker from '../../components/FrDatePicker';
import { parseNumericInput } from '../../utils/numericInput';
import type { TransactionFormApi } from './types';

type TradeFieldsProps = Pick<
  TransactionFormApi,
  | 'form' | 'setForm' | 'setField' | 'isEditing' | 'filteredProducts'
  | 'operationType' | 'setOperationType'
  | 'isCashDirectDeposit' | 'isEurCurrency' | 'isCurrencyLocked'
  | 'handleTickerChange' | 'handleCurrencyChange'
> & {
  ecbRateButton: ReactNode;
};

/** Ticker, currency, direction, fractional-order switch, date and rate of an Actif/Frais/Revenu row. */
export default function TradeFields({
  form, setForm, setField, isEditing, filteredProducts,
  operationType, setOperationType,
  isCashDirectDeposit, isEurCurrency, isCurrencyLocked,
  handleTickerChange, handleCurrencyChange,
  ecbRateButton,
}: TradeFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      {/* Ticker */}
      <FormGroup label={t('transactions.fields.ticker')} isRequired fieldId="tx-ticker" style={{ marginBottom: '1rem' }}>
        <FormSelect
          id="tx-ticker"
          value={form.ticker}
          onChange={handleTickerChange}
          aria-label={t('transactions.fields.ticker')}
          style={{ width: '100%' }}
        >
          <FormSelectOption value="" label={t('transactions.selectProduct')} isDisabled />
          {filteredProducts.map((p) => (
            <FormSelectOption
              key={p.ticker}
              value={p.ticker}
              label={`${p.ticker} — ${p.name}`}
            />
          ))}
        </FormSelect>
      </FormGroup>

      {/* Devise — grisée quand un ticker avec devise connue est sélectionné */}
      <FormGroup label={t('transactions.fields.currency')} isRequired fieldId="tx-currency" style={{ marginBottom: '1rem' }}>
        <TextInput
          id="tx-currency"
          type="text"
          value={form.currency}
          onChange={handleCurrencyChange}
          placeholder="EUR"
          isDisabled={isCurrencyLocked}
        />
        {isCurrencyLocked && (
          <div style={{ fontSize: '0.75rem', color: '#6A6E73', marginTop: '0.25rem' }}>
            {t('transactions.fields.currencyLocked')}
          </div>
        )}
      </FormGroup>

      {/* Sens — Achat/Vente/Attribution pour Actif, placé avant Taux */}
      {form.type === 'Actif' && !isCashDirectDeposit && (
        <FormGroup label={t('transactions.fields.direction')} isRequired fieldId="tx-sens-inline" style={{ marginBottom: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <Button variant={operationType === 'buy' ? 'primary' : 'control'} size="sm"
              onClick={() => setOperationType('buy')}>📉 {t('transactions.direction.buy')}</Button>
            <Button variant={operationType === 'sell' ? 'primary' : 'control'} size="sm"
              onClick={() => setOperationType('sell')}>📈 {t('transactions.direction.sell')}</Button>
            <Button variant={operationType === 'grant' ? 'primary' : 'control'} size="sm"
              onClick={() => {
                setOperationType('grant');
                setForm((prev) => ({ ...prev, unit_price: 0 }));
              }}>🎁 {t('transactions.direction.grant')}</Button>
          </div>
        </FormGroup>
      )}

      {/* Ordre fractionné — juste après Sens, uniquement pour Actif, pas en édition */}
      {form.type === 'Actif' && !isEditing && !isCashDirectDeposit && (
        <FormGroup fieldId="tx-fractional" style={{ marginBottom: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <Switch
              id="tx-fractional"
              label={t('transactions.fields.fractionalOrder')}

              isChecked={form.fractional_order}
              onChange={(_e, checked) => setForm(prev => ({
                ...prev,
                fractional_order: checked,
                additional_executions: checked ? prev.additional_executions : [],
              }))}
            />
            {form.fractional_order && (
              <span style={{ fontSize: '0.8rem', color: '#6A6E73' }}>
                {t('transactions.fractionalFeeNote')}
              </span>
            )}
          </div>
        </FormGroup>
      )}

      {/* Date — masquée si ordre fractionné (chaque exec a sa date) */}
      {!form.fractional_order && (
        <FormGroup label={t('transactions.fields.date')} isRequired fieldId="tx-date" style={{ marginBottom: '1rem' }}>
          <FrDatePicker
            id="tx-date"
            value={form.date}
            onChange={(iso) => setField('date', iso)}
          />
        </FormGroup>
      )}

      {/* Taux EUR — masqué si ordre fractionné (taux intégré par ligne) */}
      {!form.fractional_order && (
        <FormGroup
          label={t('transactions.fields.exchangeRate')}
          isRequired
          fieldId="tx-exchange"
          style={{ marginBottom: '1rem' }}
        >
          <input
            id="tx-exchange"
            type="number"
            min={0}
            step={0.0001}
            value={form.exchange_rate}
            disabled={isEurCurrency}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              if (!isEurCurrency)
                setField('exchange_rate', parseNumericInput(e.target.value));
            }}
            style={{ width: '140px', padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
          />
          {!isEurCurrency && ecbRateButton}
        </FormGroup>
      )}
    </>
  );
}
