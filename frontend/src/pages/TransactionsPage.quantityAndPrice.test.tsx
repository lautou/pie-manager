// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's trade form quantity and unit price inputs (typing, focus, the
 * Cash guard). Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeBroker } from '../../tests/utils/factories';
import {
  fillField,
  formSelect,
  frDatePickerMock,
  mockTransactionsPage,
  openNewTransactionForm,
  submitForm,
  transactionsFormatOverrides,
  transactionsPfCoreMock,
  transactionsQueriesMock,
  transactionsRouterMock,
} from '../../tests/utils/transactions-page-mocks';

vi.mock('react-router-dom', () => transactionsRouterMock);
vi.mock('@patternfly/react-core', () => transactionsPfCoreMock);
vi.mock('@patternfly/react-table', () => pfTableStubs);
vi.mock('@patternfly/react-icons', () => pfIconStubs);
vi.mock('../components/FrDatePicker', () => frDatePickerMock);
vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  ...transactionsFormatOverrides,
}));
vi.mock('../api/queries', () => transactionsQueriesMock());

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });
// A Cash product the ticker list offers (a forex position: LIQUIDITE.* cash products are only
// reachable through Dépôt/Retrait)
const fxCash = makeProduct({ ticker: 'USDEUR=X', name: 'USD position', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });

const input = (id: string) => document.getElementById(id) as HTMLInputElement;

import TransactionsPage from './TransactionsPage';

describe('TransactionsPage — quantity and unit price inputs', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ create } = mockTransactionsPage({ brokers: [mockAccount], products: [mockProduct, fxCash] }));
  });

  async function openTradeOf(user: ReturnType<typeof userEvent.setup>, ticker: string) {
    const modal = await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), ticker);
    return modal;
  }

  it('an Actif row shows the buy/sell/grant buttons and no quantity note', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    for (const name of ['📉 Achat', '📈 Vente', '🎁 Attribution']) {
      expect(modal.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(modal.queryByText(/Nombre d'unités|Revenu positif/)).not.toBeInTheDocument();
  }, 10000);

  it('typing a unit price for a non-Cash ticker updates the field and the submitted price', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openTradeOf(user, 'AAPL');

    fillField('tx-unit-price', '175.50');
    expect(input('tx-unit-price')).toHaveValue(175.5);
    await submitForm(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ ticker: 'AAPL', unit_price: 175.5 }));
  }, 10000);

  it('clearing the unit price falls back to 0', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openTradeOf(user, 'AAPL');

    fillField('tx-unit-price', '12');
    fillField('tx-unit-price', '');
    expect(input('tx-unit-price')).toHaveValue(0);
  }, 10000);

  it('a typed negative quantity is shown unsigned and a buy sends it negative', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openTradeOf(user, 'AAPL');

    fillField('tx-quantity', '-5');
    expect(input('tx-quantity')).toHaveValue(5);
    await submitForm(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ quantity: -5, operation: 'Achat' }));
  }, 10000);

  it.each([
    ['quantity', 'tx-quantity'],
    ['unit price', 'tx-unit-price'],
  ])('focusing the %s input selects its content', async (_name, id) => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openTradeOf(user, 'AAPL');

    const selectSpy = vi.spyOn(input(id), 'select');
    fireEvent.focus(input(id));
    expect(selectSpy).toHaveBeenCalled();
  }, 10000);

  it('for a Cash ticker the unit price is locked at 1: disabled, and a forced change is ignored', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openTradeOf(user, 'USDEUR=X');

    const unitPrice = input('tx-unit-price');
    expect(unitPrice.disabled).toBe(true);
    const selectSpy = vi.spyOn(unitPrice, 'select');
    fireEvent.focus(unitPrice);
    expect(selectSpy).toHaveBeenCalled();
    // fireEvent bypasses the disabled attribute in jsdom: the isCash guard must still skip it
    fireEvent.change(unitPrice, { target: { value: '999' } });
    expect(unitPrice).toHaveValue(1);
  }, 10000);
});
