// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for the inputs of a fractional order's execution rows (first and additional executions,
 * non-EUR exchange rate). The order flow itself lives in TransactionsPage.fractionalOrders.test.tsx.
 * Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeBroker } from '../../tests/utils/factories';
import {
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
import {
  execRowDate, execRowInputs, execRows, setExecRow, toggleFractionalOrder,
} from '../../tests/utils/fractional-order-helpers';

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
const usdProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });
const eurProduct = makeProduct({ ticker: 'AIR.PA', name: 'Airbus', category: 'Action', currency: 'EUR' });

type User = ReturnType<typeof userEvent.setup>;
// A row's EUR amount cell
const execEur = (row: number) => execRows()[row].querySelector('.tx-exec-eur')!.textContent;

import TransactionsPage from './TransactionsPage';

describe('TransactionsPage — fractional order execution inputs', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ create } = mockTransactionsPage({ brokers: [mockAccount], products: [usdProduct, eurProduct] }));
  });

  /** A new fractional buy of `ticker`, with one added execution row. */
  async function openOrderWithExtraRow(user: User, ticker = 'AAPL') {
    const modal = await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), ticker);
    await toggleFractionalOrder(user);
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    return modal;
  }

  it('a vente sends positive quantities, and an added execution with rate 0 uses the order rate', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    await user.click(modal.getByRole('button', { name: '📈 Vente' }));
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'AAPL');
    await toggleFractionalOrder(user);
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    setExecRow(0, { rate: '1.2', quantity: '5', price: '150' });
    setExecRow(1, { rate: '0', quantity: '3', price: '140' });
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'Vente', quantity: 5, unit_price: 150, exchange_rate: 1.2,
      additional_executions: [{ date: '2026-01-01', quantity: 3, unit_price: 140, exchange_rate: 1.2 }],
    }));
  }, 10000);

  it('each row of a non-EUR order has a rate input, and its EUR amount follows quantity × price × rate', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openOrderWithExtraRow(user);
    expect(within(execRows()[0]).getByText('Taux de change')).toBeInTheDocument();
    expect(within(execRows()[1]).getByText('Taux de change')).toBeInTheDocument();

    setExecRow(0, { rate: '0.5', quantity: '4', price: '10' });
    setExecRow(1, { rate: '2', quantity: '3', price: '10' });
    expect(execEur(0)).toBe('20.00 €');
    expect(execEur(1)).toBe('60.00 €');
  }, 10000);

  it("an added row with rate 0 shows its EUR amount at the order's rate", async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openOrderWithExtraRow(user);
    setExecRow(0, { rate: '0.5' });
    setExecRow(1, { rate: '0', quantity: '3', price: '10' });

    expect(execRowInputs(1)[0]).toHaveValue(0);
    expect(execEur(1)).toBe('15.00 €');
  }, 10000);

  it('a EUR order has no rate input in its rows', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openOrderWithExtraRow(user, 'AIR.PA');
    expect(within(execRows()[0]).queryByText('Taux de change')).not.toBeInTheDocument();
    expect(within(execRows()[1]).queryByText('Taux de change')).not.toBeInTheDocument();
    expect(execRowInputs(0)).toHaveLength(2);
    expect(execRowInputs(1)).toHaveLength(2);
  }, 10000);

  it("typing a row's date sets the order date (first row) or that execution's date", async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openOrderWithExtraRow(user);
    fireEvent.change(execRowDate(0), { target: { value: '2024-06-14' } });
    fireEvent.change(execRowDate(1), { target: { value: '2024-06-15' } });
    setExecRow(1, { quantity: '1' });
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      date: '2024-06-14',
      additional_executions: [expect.objectContaining({ date: '2024-06-15' })],
    }));
  }, 10000);

  it.each([0, 1])('focusing any number input of row %i selects its content', async (row) => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openOrderWithExtraRow(user);

    const inputs = execRowInputs(row);
    expect(inputs).toHaveLength(3);
    for (const input of inputs) {
      const selectSpy = vi.spyOn(input, 'select');
      fireEvent.focus(input);
      expect(selectSpy).toHaveBeenCalled();
    }
  }, 10000);
});
