// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Alert, Button, FormSelect, FormSelectOption } from '@patternfly/react-core';
import { Tr, Td } from '@patternfly/react-table';
import { useState } from 'react';
import { useCreateCarryForward } from '../../api/queries';
import { parseNumericInput } from '../../utils/numericInput';
import { extractApiErrorMessage } from '../../utils/errors';
import './tax.css';

/** The create form for a new carry-forward year, shown as an extra table row. */
export default function NewCarryForwardRow({
  portfolioId,
  availableYears,
  onCancel,
}: {
  portfolioId: number;
  availableYears: number[];
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const createMutation = useCreateCarryForward();
  // CarryForwardTable only renders this row when availableYears is non-empty.
  const [taxYear, setTaxYear] = useState<number>(availableYears[0]);
  const [amountAbs, setAmountAbs] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (amountAbs <= 0) {
      setError(t('taxation.amountPositive'));
      return;
    }
    try {
      await createMutation.mutateAsync({
        portfolio_id: portfolioId,
        tax_year: taxYear,
        amount_eur: -Math.abs(amountAbs),
      });
      onCancel(); // close new row on success
    } catch (err: unknown) {
      setError(extractApiErrorMessage(err, t('taxation.creationError')));
    }
  }

  return (
    <Tr data-testid="new-row">
      {/* Année */}
      <Td>
        <FormSelect
          value={String(taxYear)}
          onChange={(_e, val) => setTaxYear(Number(val))}
          aria-label={t('taxation.selectYear')}
        >
          {availableYears.map((y) => (
            <FormSelectOption key={y} value={String(y)} label={String(y)} />
          ))}
        </FormSelect>
      </Td>

      {/* Montant MV — user enters a positive value */}
      <Td>
        <input
          type="number"
          min={0}
          step={0.01}
          value={amountAbs}
          onChange={(e) => setAmountAbs(Math.abs(parseNumericInput(e.target.value)))}
          onFocus={(e) => e.target.select()}
          className="tax-new-amount-input"
          aria-label={t('taxation.amountLabel')}
        />
        {error && (
          <Alert
            variant="danger"
            isInline
            title={error}
            className="tax-mt-quarter"
          />
        )}
      </Td>

      {/* Reste à imputer — not available for new row */}
      <Td>—</Td>

      {/* Actions */}
      <Td>
        <Button
          variant="primary"
          onClick={handleSave}
          isDisabled={createMutation.isPending}
        >
          {t('common.save')}
        </Button>{' '}
        <Button variant="link" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </Td>
    </Tr>
  );
}
