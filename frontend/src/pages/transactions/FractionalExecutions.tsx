// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { FormGroup } from '@patternfly/react-core';
import FrDatePicker from '../../components/FrDatePicker';
import { formatEUR } from '../../utils/format';
import { parseNumericInput } from '../../utils/numericInput';
import { executionEur, executionRate, fractionalOrderTotals } from '../../utils/fractionalExecutions';
import { defaultExecRow } from '../../hooks/useTransactionForm';
import type { TransactionFormApi } from './types';
import './transactions.css';

type FractionalExecutionsProps = Pick<TransactionFormApi, 'form' | 'setField' | 'isEurCurrency'>;

/** The executions of a fractional order: the first one (form.date/quantity/unit_price) plus extra rows. */
export default function FractionalExecutions({ form, setField, isEurCurrency }: FractionalExecutionsProps) {
  const { t } = useTranslation();
  const fractionalTotals = fractionalOrderTotals(form, form.additional_executions);
  return (
    <FormGroup fieldId="tx-executions" className="tx-mb-075">
      {/* Unified executions section — 1ère + suivantes */}
      <div className="tx-exec-panel">
          <div className="tx-exec-title">
            {t('transactions.executions')}
          </div>
          {/* Première exécution — utilise form.date / form.quantity / form.unit_price */}
          <div className="tx-exec-row">
            <div>
              <span className="tx-exec-label">{t('common.date')}</span>
              <FrDatePicker
                value={form.date}
                onChange={(iso) => setField('date', iso)}
              />
            </div>
            {!isEurCurrency && (
              <div>
                <span className="tx-exec-label">{t('transactions.fields.exchangeRate')}</span>
                <input
                  type="number" min={0} step={0.0001}
                  value={form.exchange_rate}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setField('exchange_rate', parseNumericInput(e.target.value))}
                  className="tx-exec-input tx-exec-input--first tx-w-70"
                />
              </div>
            )}
            <div>
              <span className="tx-exec-label">{t('common.quantity')}</span>
              <input
                type="number" min={0} step={1}
                value={Math.abs(form.quantity)}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setField('quantity', Math.abs(parseNumericInput(e.target.value)))}
                className="tx-exec-input tx-exec-input--first tx-w-90"
              />
            </div>
            <div>
              <span className="tx-exec-label">{t('transactions.fields.unitPrice')}</span>
              <input
                type="number" min={0} step={0.0001}
                value={form.unit_price}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setField('unit_price', parseNumericInput(e.target.value))}
                className="tx-exec-input tx-exec-input--first tx-w-100"
              />
            </div>
            <div className="tx-exec-eur">
              {formatEUR(executionEur(form.quantity, form.unit_price, form.exchange_rate))}
            </div>
            <div className="tx-exec-cell">
              <span className="tx-exec-first">{t('transactions.firstExec')}</span>
            </div>
          </div>
          {/* Exécutions supplémentaires */}
          {form.additional_executions.map((exec, idx) => (
            <div key={idx} className="tx-exec-row">
              <div>
                <span className="tx-exec-label">{t('common.date')}</span>
                <FrDatePicker
                  value={exec.date}
                  onChange={(iso) => {
                    const updated = [...form.additional_executions];
                    updated[idx] = { ...updated[idx], date: iso };
                    setField('additional_executions', updated);
                  }}
                />
              </div>
              {!isEurCurrency && (
                <div>
                  <span className="tx-exec-label">{t('transactions.fields.exchangeRate')}</span>
                  <input
                    type="number" min={0} step={0.0001}
                    value={exec.exchange_rate}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const updated = [...form.additional_executions];
                      updated[idx] = { ...updated[idx], exchange_rate: parseNumericInput(e.target.value) };
                      setField('additional_executions', updated);
                    }}
                    className="tx-exec-input tx-w-70"
                  />
                </div>
              )}
              <div>
                <span className="tx-exec-label">{t('common.quantity')}</span>
                <input
                  type="number" min={0} step={1}
                  value={exec.quantity}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const updated = [...form.additional_executions];
                    updated[idx] = { ...updated[idx], quantity: parseNumericInput(e.target.value) };
                    setField('additional_executions', updated);
                  }}
                  className="tx-exec-input tx-w-90"
                />
              </div>
              <div>
                <span className="tx-exec-label">{t('transactions.fields.unitPrice')}</span>
                <input
                  type="number" min={0} step={0.0001}
                  value={exec.unit_price}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const updated = [...form.additional_executions];
                    updated[idx] = { ...updated[idx], unit_price: parseNumericInput(e.target.value) };
                    setField('additional_executions', updated);
                  }}
                  className="tx-exec-input tx-w-100"
                />
              </div>
              <div className="tx-exec-eur">
                {formatEUR(executionEur(exec.quantity, exec.unit_price, executionRate(exec, form.exchange_rate)))}
              </div>
              <div className="tx-exec-cell">
                <button
                  type="button"
                  onClick={() => {
                    const updated = form.additional_executions.filter((_, i) => i !== idx);
                    setField('additional_executions', updated);
                  }}
                  className="tx-exec-remove"
                  aria-label={t('common.delete')}
                >×</button>
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setField('additional_executions', [
              ...form.additional_executions,
              defaultExecRow(form),
            ])}
            className="tx-exec-add"
          >+ {t('transactions.addExecution')}</button>
          <div className="tx-exec-total">
            {t('transactions.fractionalTotal', {
              amount: formatEUR(fractionalTotals.eur),
              count: fractionalTotals.quantity,
            })}
          </div>
        </div>
    </FormGroup>
  );
}
