// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button, FormGroup } from '@patternfly/react-core';
import { parseNumericInput } from '../../utils/numericInput';
import type { TransactionFormApi } from './types';
import './transactions.css';

type FeeModeToggleProps = Pick<TransactionFormApi, 'setField' | 'flatFee' | 'setFlatFee'>;

/** Toggle Forfait / Par unité — Frais rows only. */
export function FeeModeToggle({ setField, flatFee, setFlatFee }: FeeModeToggleProps) {
  const { t } = useTranslation();
  return (
    <FormGroup fieldId="tx-frais-mode" className="tx-mb-075">
      <div className="tx-toggle-row">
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
        <span className="tx-hint">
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
      className="tx-mb-1"
    >
      {
        form.type === 'Actif' && isCashDirectDeposit ? (
        <>
          <div className="tx-button-group tx-mb-05">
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
            className="tx-input tx-input--160"
          />
        </>
      ) : (
        <>
          {form.type !== 'Actif' && (
            <div className="tx-hint tx-mb-025">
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
            className="tx-input tx-input--160"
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
      className="tx-mb-1"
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
        className="tx-input tx-input--140"
      />
    </FormGroup>
  );
}
