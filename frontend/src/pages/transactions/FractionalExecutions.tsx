// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { FormGroup } from '@patternfly/react-core';
import FrDatePicker from '../../components/FrDatePicker';
import { formatEUR } from '../../utils/format';
import { parseNumericInput } from '../../utils/numericInput';
import { executionEur, executionRate, fractionalOrderTotals } from '../../utils/fractionalExecutions';
import { defaultExecRow } from '../../hooks/useTransactionForm';
import type { TransactionFormApi } from './types';

type FractionalExecutionsProps = Pick<TransactionFormApi, 'form' | 'setField' | 'isEurCurrency'>;

/** The executions of a fractional order: the first one (form.date/quantity/unit_price) plus extra rows. */
export default function FractionalExecutions({ form, setField, isEurCurrency }: FractionalExecutionsProps) {
  const { t } = useTranslation();
  const fractionalTotals = fractionalOrderTotals(form, form.additional_executions);
  return (
    <FormGroup fieldId="tx-executions" style={{ marginBottom: '0.75rem' }}>
      {/* Unified executions section — 1ère + suivantes */}
      <div style={{ border: '1px solid #ddd', borderRadius: 6, padding: '0.75rem' }}>
          <div style={{ fontSize: '0.8rem', color: '#6A6E73', fontWeight: 600, marginBottom: '0.5rem' }}>
            {t('transactions.executions')}
          </div>
          {/* Première exécution — utilise form.date / form.quantity / form.unit_price */}
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
            <div>
              <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('common.date')}</span>
              <FrDatePicker
                value={form.date}
                onChange={(iso) => setField('date', iso)}
              />
            </div>
            {!isEurCurrency && (
              <div>
                <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('transactions.fields.exchangeRate')}</span>
                <input
                  type="number" min={0} step={0.0001}
                  value={form.exchange_rate}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setField('exchange_rate', parseNumericInput(e.target.value))}
                  style={{ width: '70px', padding: '4px 6px', border: '1px solid #0066CC', borderRadius: 4, fontSize: '0.9rem' }}
                />
              </div>
            )}
            <div>
              <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('common.quantity')}</span>
              <input
                type="number" min={0} step={1}
                value={Math.abs(form.quantity)}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setField('quantity', Math.abs(parseNumericInput(e.target.value)))}
                style={{ width: '90px', padding: '4px 6px', border: '1px solid #0066CC', borderRadius: 4, fontSize: '0.9rem' }}
              />
            </div>
            <div>
              <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('transactions.fields.unitPrice')}</span>
              <input
                type="number" min={0} step={0.0001}
                value={form.unit_price}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setField('unit_price', parseNumericInput(e.target.value))}
                style={{ width: '100px', padding: '4px 6px', border: '1px solid #0066CC', borderRadius: 4, fontSize: '0.9rem' }}
              />
            </div>
            <div style={{ paddingTop: '1.1rem', minWidth: '70px', fontSize: '0.82rem', color: '#444' }}>
              {formatEUR(executionEur(form.quantity, form.unit_price, form.exchange_rate))}
            </div>
            <div style={{ paddingTop: '1.1rem' }}>
              <span style={{ fontSize: '0.75rem', color: '#0066CC', fontStyle: 'italic' }}>{t('transactions.firstExec')}</span>
            </div>
          </div>
          {/* Exécutions supplémentaires */}
          {form.additional_executions.map((exec, idx) => (
            <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
              <div>
                <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('common.date')}</span>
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
                  <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('transactions.fields.exchangeRate')}</span>
                  <input
                    type="number" min={0} step={0.0001}
                    value={exec.exchange_rate}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const updated = [...form.additional_executions];
                      updated[idx] = { ...updated[idx], exchange_rate: parseNumericInput(e.target.value) };
                      setField('additional_executions', updated);
                    }}
                    style={{ width: '70px', padding: '4px 6px', border: '1px solid #ccc', borderRadius: 4, fontSize: '0.9rem' }}
                  />
                </div>
              )}
              <div>
                <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('common.quantity')}</span>
                <input
                  type="number" min={0} step={1}
                  value={exec.quantity}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const updated = [...form.additional_executions];
                    updated[idx] = { ...updated[idx], quantity: parseNumericInput(e.target.value) };
                    setField('additional_executions', updated);
                  }}
                  style={{ width: '90px', padding: '4px 6px', border: '1px solid #ccc', borderRadius: 4, fontSize: '0.9rem' }}
                />
              </div>
              <div>
                <span style={{ fontSize: '0.75rem', color: '#6A6E73', display: 'block' }}>{t('transactions.fields.unitPrice')}</span>
                <input
                  type="number" min={0} step={0.0001}
                  value={exec.unit_price}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const updated = [...form.additional_executions];
                    updated[idx] = { ...updated[idx], unit_price: parseNumericInput(e.target.value) };
                    setField('additional_executions', updated);
                  }}
                  style={{ width: '100px', padding: '4px 6px', border: '1px solid #ccc', borderRadius: 4, fontSize: '0.9rem' }}
                />
              </div>
              <div style={{ paddingTop: '1.1rem', minWidth: '70px', fontSize: '0.82rem', color: '#444' }}>
                {formatEUR(executionEur(exec.quantity, exec.unit_price, executionRate(exec, form.exchange_rate)))}
              </div>
              <div style={{ paddingTop: '1.1rem' }}>
                <button
                  type="button"
                  onClick={() => {
                    const updated = form.additional_executions.filter((_, i) => i !== idx);
                    setField('additional_executions', updated);
                  }}
                  style={{ background: '#FAEAE8', border: '1px solid #C9190B', color: '#C9190B', borderRadius: 4, padding: '4px 8px', cursor: 'pointer', fontSize: '0.85rem' }}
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
            style={{ marginTop: '0.25rem', background: '#f0f8ff', border: '1px solid #0066CC', color: '#0066CC', borderRadius: 4, padding: '4px 10px', cursor: 'pointer', fontSize: '0.82rem' }}
          >+ {t('transactions.addExecution')}</button>
          <div style={{ marginTop: '0.5rem', fontSize: '0.82rem', color: '#6A6E73' }}>
            {t('transactions.fractionalTotal', {
              amount: formatEUR(fractionalTotals.eur),
              count: fractionalTotals.quantity,
            })}
          </div>
        </div>
    </FormGroup>
  );
}
