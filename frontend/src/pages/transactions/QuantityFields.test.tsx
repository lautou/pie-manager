// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs } from '../../../tests/utils/patternfly-mocks';
import { emptyForm } from '../../utils/transactionFormRules';

vi.mock('@patternfly/react-core', () => ({ ...pfCoreStubs }));

import { QuantityField } from './QuantityFields';

describe('QuantityField — Actif row on a direct cash product', () => {
  // A forex position whose product currency matches the account's (JPYEUR=X is stored in EUR,
  // see CLAUDE.md) makes an Actif row a direct cash movement: a deposit/withdrawal toggle
  // plus an unsigned quantity.
  function renderField(direction: 'deposit' | 'withdrawal' = 'deposit') {
    const setField = vi.fn();
    const setDirection = vi.fn();
    render(
      <QuantityField
        form={{ ...emptyForm(), type: 'Actif', ticker: 'JPYEUR=X', quantity: -3 }}
        setField={setField}
        direction={direction}
        setDirection={setDirection}
        isCashDirectDeposit
      />,
    );
    return { setField, setDirection, input: document.getElementById('tx-quantity') as HTMLInputElement };
  }

  it('switches direction with the deposit/withdrawal buttons', () => {
    const { setDirection } = renderField('deposit');
    fireEvent.click(screen.getByRole('button', { name: 'Retrait' }));
    expect(setDirection).toHaveBeenLastCalledWith('withdrawal');
    fireEvent.click(screen.getByRole('button', { name: 'Dépôt' }));
    expect(setDirection).toHaveBeenLastCalledWith('deposit');
  });

  it('shows the quantity unsigned and stores what is typed unsigned', () => {
    const { setField, input } = renderField('withdrawal');
    expect(input.value).toBe('3');
    fireEvent.change(input, { target: { value: '-7' } });
    expect(setField).toHaveBeenCalledWith('quantity', 7);
  });

  it('selects the quantity on focus', () => {
    const { input } = renderField();
    const select = vi.spyOn(input, 'select');
    fireEvent.focus(input);
    expect(select).toHaveBeenCalled();
  });
});
