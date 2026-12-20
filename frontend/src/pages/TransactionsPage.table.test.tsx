// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's transaction table: rows, running-balance cells, pagination, the
 * date filter and deleting a row. Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeTransaction, makeBroker } from '../../tests/utils/factories';
import {
  frDatePickerMock,
  mockTransactionsPage,
  tableRowOf,
  transactionsFormatOverrides,
  transactionsPfCoreMock,
  transactionsQueriesMock,
  transactionsRouterMock,
  txQueries,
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

const mockUseTransactions = txQueries.useTransactions;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });
const mockTransaction = makeTransaction({
  date: '2024-01-15',
  type: 'Actif',
  ticker: 'AAPL',
  currency: 'USD',
  exchange_rate: 1.1,
  quantity: -10,
  unit_price: 150,
  unit_price_eur: 136,
  total_amount: -1500,
  total_amount_eur: -1363,
});

import TransactionsPage from './TransactionsPage';

const cellTexts = (row: HTMLTableRowElement) => Array.from(row.cells).map((c) => c.textContent);
// Cells of a row with the currency columns shown
const NATIVE_PRICE = 6, NATIVE_TOTAL = 8, BALANCE_CURRENCY = 10, BALANCE_EUR = 11;
const setup = (transactions: ReturnType<typeof makeTransaction>[]) =>
  mockTransactionsPage({ transactions, brokers: [mockAccount], products: [mockProduct] });

describe('TransactionsPage — transaction rows and running balances', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('an EUR transaction shows — in the native-currency price and total columns', () => {
    setup([{ ...mockTransaction, currency: 'EUR', ticker: 'LIQUIDITE.EURO' }]);
    render(<TransactionsPage />);
    const cells = cellTexts(tableRowOf('LIQUIDITE.EURO'));
    expect(cells[NATIVE_PRICE]).toBe('—');
    expect(cells[NATIVE_TOTAL]).toBe('—');
  });

  it('shows the EUR balance for an end-of-day EUR transaction with balance_eur set', () => {
    setup([{
      ...mockTransaction, id: 99, currency: 'EUR', ticker: 'LIQUIDITE.EURO', balance_currency: null, balance_eur: 5000,
    }]);
    render(<TransactionsPage />);
    const cells = cellTexts(tableRowOf('LIQUIDITE.EURO'));
    expect(cells[BALANCE_CURRENCY]).toBe('—');
    expect(cells[BALANCE_EUR]).toBe('5000.00 €');
  });

  it('only the latest transaction of a (date, currency) group shows its balances', () => {
    // Rows come sorted by id DESC: id 2 closes the day, id 1 does not
    setup([
      { ...mockTransaction, id: 2, ticker: 'AAPL', currency: 'USD', balance_currency: 1000, balance_eur: null },
      { ...mockTransaction, id: 1, ticker: 'MSFT', currency: 'USD', balance_currency: 900, balance_eur: null },
    ]);
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('AAPL'))[BALANCE_CURRENCY]).toBe('1000');
    const earlier = cellTexts(tableRowOf('MSFT'));
    expect(earlier[BALANCE_CURRENCY]).toBe('—');
    expect(earlier[BALANCE_EUR]).toBe('—');
  });

  it('an end-of-day non-EUR transaction shows balance_currency and its EUR value at the row rate', () => {
    setup([{ ...mockTransaction, id: 5, currency: 'USD', balance_currency: 1500, balance_eur: null, exchange_rate: 1.1 }]);
    render(<TransactionsPage />);
    const cells = cellTexts(tableRowOf('AAPL'));
    expect(cells[BALANCE_CURRENCY]).toBe('1500');
    expect(cells[BALANCE_EUR]).toBe('1650.00 €');
  });

  it('a row whose account is not in the broker list shows the raw account id', () => {
    setup([{ ...mockTransaction, id: 99, currency: 'CHF', account_id: 99 }]);
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('AAPL'))[1]).toBe('99');
  });
});

describe('TransactionsPage — pagination and date filter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('the per-page selector changes the page size and goes back to page 1', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ ...mockTransaction, id: 100 - i, ticker: `T${i}` }));
    setup(rows);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    expect(screen.getAllByRole('button', { name: 'edit' })).toHaveLength(50);

    await user.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(screen.getAllByRole('button', { name: 'edit' })).toHaveLength(10);

    await user.click(screen.getByRole('button', { name: 'Per Page 20' }));
    expect(screen.getAllByRole('button', { name: 'edit' })).toHaveLength(20);
    expect(tableRowOf('T0')).toBeInTheDocument();
  }, 10000);

  it('changing the date-to filter passes date_to to useTransactions', () => {
    setup([mockTransaction]);
    render(<TransactionsPage />);

    // The toolbar's two date filters (the form is closed): date from, then date to
    const [, dateTo] = Array.from(document.querySelectorAll('input[type="date"]'));
    fireEvent.change(dateTo, { target: { value: '2024-12-31' } });
    expect(mockUseTransactions).toHaveBeenLastCalledWith('1', expect.objectContaining({ date_to: '2024-12-31' }));
  });
});

describe('TransactionsPage — deleting a transaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const clickTrash = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(within(tableRowOf('AAPL')).getByRole('button', { name: 'trash' }));

  it('cancelling the confirm modal deletes nothing and closes it', async () => {
    const { remove } = setup([mockTransaction]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await clickTrash(user);
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByText('Supprimer cette transaction ?')).not.toBeInTheDocument();
  }, 10000);

  it('confirming the delete modal calls the delete mutation with the transaction id, then closes it', async () => {
    const { remove } = setup([mockTransaction]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await clickTrash(user);
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    expect(remove).toHaveBeenCalledWith({ id: mockTransaction.id, portfolio_id: 1 });
    expect(screen.queryByText('Supprimer cette transaction ?')).not.toBeInTheDocument();
  }, 10000);

  it.each([
    ['the API error message', { response: { data: { detail: { code: 'x.y', message: 'Boom' } } } }, 'Boom'],
    ['"Erreur suppression" when the error has no detail', new Error('Network error'), 'Erreur suppression'],
  ])('a failed delete shows %s in the still-open modal', async (_label, error, message) => {
    const { remove } = setup([mockTransaction]);
    remove.mockRejectedValueOnce(error);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await clickTrash(user);
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText('Supprimer cette transaction ?')).toBeInTheDocument();
  }, 10000);

  it('reopening the modal after a failed delete shows no stale error', async () => {
    const { remove } = setup([mockTransaction]);
    remove.mockRejectedValueOnce(new Error('Network error'));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await clickTrash(user);
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    await screen.findByText('Erreur suppression');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    await clickTrash(user);
    expect(screen.queryByText('Erreur suppression')).not.toBeInTheDocument();
  }, 10000);

  it('deleting the only row of the last page goes back to the previous page', async () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({ ...mockTransaction, id: 100 - i, ticker: `T${i}` }));
    setup(rows);
    const user = userEvent.setup({ delay: null });
    const { rerender } = render(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(screen.getAllByRole('button', { name: 'edit' })).toHaveLength(1);

    setup(rows.slice(0, 50));
    rerender(<TransactionsPage />);
    expect(screen.getAllByRole('button', { name: 'edit' })).toHaveLength(50);
  }, 10000);
});
