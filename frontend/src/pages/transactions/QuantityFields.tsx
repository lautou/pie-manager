// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button, FormGroup } from '@patternfly/react-core';
import { parseNumericInput } from '../../utils/numericInput';
import type { TransactionFormApi } from './types';

type FeeModeToggleProps = Pick<TransactionFormApi, 'setField' | 'flatFee' | 'setFlatFee'>;

/** Toggle Forfait / Par unité — Frais rows only. */
export function FeeModeToggle({ setField, flatFee, setFlatFee }: FeeModeToggleProps) {
  const { t } = useTranslation();
  return (
    <FormGroup fieldId="tx-frais-mode" style={{ marginBottom: '0.75rem' }}>
      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
        <Button
          variant={flatFee ? 'primary' : 'tertiary'}
          size="sm"
          onClick={() => { setFlatFee(true); setField('quantity', 1); }}
        >
          {t('transactions.flatFee')}
        </Button>
        <Button
          variant={!flatFee ? 'primary' : 'tertiary'}
          size="sm"
          onClick={() => setFlatFee(false)}
        >
          {t('transactions.perUnit')}
        </Button>
        <span style={{ fontSize: '0.8rem', color: '#6A6E73' }}>
          {flatFee
            ? t('transactions.flatFeeDesc')
            : t('transactions.perUnitDesc')}
        </span>
      </div>
    </FormGroup>
  );
}

type QuantityFieldProps = Pick<TransactionFormApi, 'form' | 'setField' | 'direction' | 'setDirection' | 'isCashDirectDeposit'>;

/** The quantity field of an Actif/Frais/Revenu row (the caller hides it when it doesn't apply). */
export function QuantityField({ form, setField, direction, setDirection, isCashDirectDeposit }: QuantityFieldProps) {
  const { t } = useTranslation();
  return (
    <FormGroup
      label={t('transactions.fields.quantity')}
      isRequired
      fieldId="tx-quantity"
      style={{ marginBottom: '1rem' }}
    >
      {
        /* v8 ignore next 28 -- @preserve */
        form.type === 'Actif' && isCashDirectDeposit ? (
        <>
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
            <Button
              variant={direction === 'deposit' ? 'primary' : 'control'}
              size="sm"
              onClick={() => setDirection('deposit')}
            >
              {t('transactions.direction.deposit')}
            </Button>
            <Button
              variant={direction === 'withdrawal' ? 'primary' : 'control'}
              size="sm"
              onClick={() => setDirection('withdrawal')}
            >
              {t('transactions.direction.withdrawal')}
            </Button>
          </div>
          <input
            id="tx-quantity"
            type="number"
            min={0}
            step={1}
            value={Math.abs(form.quantity)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setField('quantity', Math.abs(parseNumericInput(e.target.value)))}
            style={{ width: '160px', padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
          />
        </>
      ) : (
        <>
          {form.type !== 'Actif' && (
            <div style={{ fontSize: '0.8rem', color: '#6A6E73', marginBottom: '0.25rem' }}>
              {form.type === 'Frais'
                ? t('transactions.quantityNoteFrais')
                : t('transactions.quantityNoteRevenu')}
            </div>
          )}
          <input
            id="tx-quantity"
            type="number"
            step={1}
            min={0}
            value={Math.abs(form.quantity)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setField('quantity', Math.abs(parseNumericInput(e.target.value)))}
            style={{ width: '160px', padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
          />
        </>
      )}
    </FormGroup>
  );
}

type UnitPriceFieldProps = Pick<TransactionFormApi, 'form' | 'setField' | 'flatFee' | 'isCash'>;

/** Prix unitaire (the total for a flat Frais row); locked for a cash product. */
export function UnitPriceField({ form, setField, flatFee, isCash }: UnitPriceFieldProps) {
  const { t } = useTranslation();
  return (
    <FormGroup
      label={form.type === 'Frais' && flatFee ? t('common.total') : t('transactions.fields.unitPrice')}
      isRequired
      fieldId="tx-unit-price"
      style={{ marginBottom: '1rem' }}
    >
      <input
        id="tx-unit-price"
        type="number"
        min={0}
        step={0.0001}
        value={form.unit_price}
        disabled={isCash}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          if (!isCash)
            setField('unit_price', parseNumericInput(e.target.value));
        }}
        style={{ width: '140px', padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
      />
    </FormGroup>
  );
}
