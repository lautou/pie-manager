// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage: loading and error states, the table, the toolbar filters, and
 * opening the add/edit form. Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeTransaction, makeBroker } from '../../tests/utils/factories';
import {
  fillField,
  formSelect,
  frDatePickerMock,
  mockTransactionsPage,
  openEditForm,
  openNewTransactionForm,
  submitForm,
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

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });

const cellTexts = (row: HTMLTableRowElement) => Array.from(row.cells).map((c) => c.textContent);
// The toolbar's two date filters (the form is closed): date from, then date to
const toolbarDateInputs = () => Array.from(document.querySelectorAll('input[type="date"]'));

import TransactionsPage from './TransactionsPage';

describe('TransactionsPage', () => {
  const setup = (transactions = [mockTransaction]) =>
    mockTransactionsPage({ transactions, brokers: [mockAccount], products: [mockProduct] });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a spinner and no table while loading', () => {
    setup();
    mockUseTransactions.mockReturnValue({ data: [], isLoading: true, isError: false });
    render(<TransactionsPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the loading error alert, and no table, when the query fails', () => {
    setup();
    mockUseTransactions.mockReturnValue({ data: [], isLoading: false, isError: true });
    render(<TransactionsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('Erreur lors du chargement des transactions.');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders the page title as its heading', () => {
    setup([]);
    render(<TransactionsPage />);
    expect(screen.getByRole('heading', { name: 'Transactions' })).toBeInTheDocument();
  });

  it('shows the empty state across every column, with or without the currency columns', async () => {
    setup([]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const emptyCell = () => screen.getByRole('cell', { name: 'Aucune transaction trouvée.' });
    expect(emptyCell()).toHaveAttribute('colspan', '13');

    await user.click(screen.getByRole('checkbox', { name: 'Colonnes devise' }));
    expect(emptyCell()).toHaveAttribute('colspan', '10');
  });

  it("renders each transaction's values in its row, the quantity signed", () => {
    setup();
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('AAPL'))).toEqual([
      '2024-01-15', 'Degiro', 'Actif', '—', 'AAPL', '-10',
      '150', '136.000 €', '-1500', '-1363.00 €', '—', '—', 'edittrash',
    ]);
  });

  it('shows a fractional quantity with its decimals', () => {
    setup([{ ...mockTransaction, quantity: 0.5, ticker: 'BTC' }]);
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('BTC'))[5]).toBe('0.5');
  });

  it('clicking a composable ticker opens its composition modal, and closing it clears it', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByRole('button', { name: 'AAPL' }));
    expect(within(screen.getByTestId('modal')).getByText('Composition — AAPL')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('opens the empty "new transaction" form, and closes it', async () => {
    setup([]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openNewTransactionForm(user);
    expect(modal.getByText('Nouvelle transaction')).toBeInTheDocument();
    expect(formSelect('Type').value).toBe('Actif');
    expect(formSelect('Compte').value).toBe('');
    expect(formSelect('Ticker').value).toBe('');

    await user.click(modal.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('the currency-columns switch hides the native-currency columns', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    expect(screen.getByRole('columnheader', { name: 'Total devise' })).toBeInTheDocument();
    expect(tableRowOf('AAPL').cells).toHaveLength(13);

    await user.click(screen.getByRole('checkbox', { name: 'Colonnes devise' }));
    expect(screen.queryByRole('columnheader', { name: 'Total devise' })).not.toBeInTheDocument();
    expect(cellTexts(tableRowOf('AAPL'))).toEqual([
      '2024-01-15', 'Degiro', 'Actif', '—', 'AAPL', '-10', '136.000 €', '-1363.00 €', '—', 'edittrash',
    ]);
  });

  it('shows a currency legend built from the currencies of the transactions', () => {
    setup([mockTransaction, { ...mockTransaction, id: 99, currency: 'CHF' }, { ...mockTransaction, id: 98, currency: 'EUR' }]);
    render(<TransactionsPage />);
    const legend = screen.getByText(/Légende devise/i).parentElement!;
    expect(Array.from(legend.children).slice(1).map((el) => el.textContent)).toEqual(['EUR', 'CHF', 'USD']);
  });

  it("opens the edit form filled with the transaction's values", async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openEditForm(user);
    expect(modal.getByText('Modifier la transaction')).toBeInTheDocument();
    expect(formSelect('Compte').value).toBe('1');
    expect(formSelect('Ticker').value).toBe('AAPL');
    expect(document.getElementById('tx-exchange')).toHaveValue(1.1);
    expect(document.getElementById('tx-quantity')).toHaveValue(10);
    expect(document.getElementById('tx-unit-price')).toHaveValue(150);
    expect(modal.getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
  });

  it('typing a ticker filters the query by that ticker, and an empty result shows the empty state', async () => {
    setup([]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.type(screen.getByPlaceholderText('Ticker'), 'XYZ');
    expect(mockUseTransactions).toHaveBeenLastCalledWith('1', expect.objectContaining({ ticker: 'XYZ' }));
    expect(screen.getByRole('cell', { name: 'Aucune transaction trouvée.' })).toBeInTheDocument();
  });

  it('shows pagination when there are transactions', () => {
    setup();
    render(<TransactionsPage />);
    expect(screen.getByTestId('pagination')).toBeInTheDocument();
  });

  it('a page past the last one falls back to the last page instead of an empty table', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    expect(tableRowOf('AAPL')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(tableRowOf('AAPL')).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: 'Aucune transaction trouvée.' })).not.toBeInTheDocument();
  });

  it("clicking a row's trash button asks to confirm the deletion", async () => {
    const { remove } = setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(within(tableRowOf('AAPL')).getByRole('button', { name: 'trash' }));
    expect(screen.getByText('Supprimer cette transaction ?')).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
  });

  it('switching the form to Frais shows the fee-mode toggle instead of the buy/sell buttons', async () => {
    setup([]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openNewTransactionForm(user);
    expect(modal.getByRole('button', { name: '📉 Achat' })).toBeInTheDocument();
    await user.selectOptions(formSelect('Type'), 'Frais');
    expect(modal.getByRole('button', { name: '💶 Forfait' })).toBeInTheDocument();
    expect(modal.queryByRole('button', { name: '📉 Achat' })).not.toBeInTheDocument();
  });

  it('Sens column shows Achat for an Actif transaction with operation=Achat', () => {
    setup([{ ...mockTransaction, operation: 'Achat' }]);
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('AAPL'))[3]).toBe('Achat');
  });

  it('Sens column shows Vente for an Actif transaction with operation=Vente', () => {
    setup([{ ...mockTransaction, operation: 'Vente' }]);
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('AAPL'))[3]).toBe('Vente');
  });

  it('Sens column shows Dépôt/Retrait for LIQUIDITE.EURO transactions, and — for Frais', () => {
    setup([
      { ...mockTransaction, id: 10, ticker: 'LIQUIDITE.EURO', date: '2024-01-10', quantity: 500, operation: null },
      { ...mockTransaction, id: 11, ticker: 'LIQUIDITE.EURO', date: '2024-01-11', quantity: -200, operation: null },
      { ...mockTransaction, id: 12, type: 'Frais', ticker: 'FRAIS.COURTAGE.EUR', operation: null },
    ]);
    render(<TransactionsPage />);
    expect(cellTexts(tableRowOf('2024-01-10'))[3]).toBe('Dépôt');
    expect(cellTexts(tableRowOf('2024-01-11'))[3]).toBe('Retrait');
    expect(cellTexts(tableRowOf('FRAIS.COURTAGE.EUR'))[3]).toBe('—');
  });

  it('submitting a filled new buy creates it and closes the form', async () => {
    const { create } = setup([]);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'AAPL');
    fillField('tx-exchange', '0.9');
    fillField('tx-quantity', '10');
    fillField('tx-unit-price', '150');
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      portfolio_id: 1, account_id: 1, type: 'Actif', ticker: 'AAPL', currency: 'USD',
      exchange_rate: 0.9, quantity: -10, unit_price: 150, operation: 'Achat',
    }));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('can filter by account — passes account_id to useTransactions', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Compte' }), '1');
    expect(mockUseTransactions).toHaveBeenLastCalledWith('1', expect.objectContaining({ account_id: 1 }));
  });

  it('can filter by currency — passes currency to useTransactions', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Devise' }), 'USD');
    expect(mockUseTransactions).toHaveBeenLastCalledWith('1', expect.objectContaining({ currency: 'USD' }));
  });

  it('currency dropdown offers the currencies of the server result', () => {
    mockTransactionsPage({
      transactions: [
        { ...mockTransaction, id: 1, account_id: 1, currency: 'USD' },
        { ...mockTransaction, id: 2, account_id: 2, currency: 'JPY' },
      ],
      brokers: [mockAccount, makeBroker({ id: 2, name: 'BourseDir', currency: 'EUR' })],
      products: [mockProduct],
    });
    render(<TransactionsPage />);

    const currencySelect = screen.getByRole('combobox', { name: 'Devise' }) as HTMLSelectElement;
    expect(Array.from(currencySelect.options).map((o) => o.value)).toEqual(['', 'JPY', 'USD']);
  });

  it('currency filter resets when switching account', async () => {
    mockTransactionsPage({
      transactions: [{ ...mockTransaction, id: 1, account_id: 1, currency: 'USD' }],
      brokers: [mockAccount, makeBroker({ id: 2, name: 'BourseDir', currency: 'EUR' })],
      products: [mockProduct],
    });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const currencySelect = screen.getByRole('combobox', { name: 'Devise' });
    await user.selectOptions(currencySelect, 'USD');
    expect(currencySelect).toHaveValue('USD');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Compte' }), '2');
    expect(currencySelect).toHaveValue('');
    expect(mockUseTransactions).toHaveBeenLastCalledWith('1', expect.objectContaining({ account_id: 2, currency: undefined }));
  });

  it('picking a "date from" filter passes date_from to useTransactions', async () => {
    setup();
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.type(toolbarDateInputs()[0], '2024-01-01');
    expect(mockUseTransactions).toHaveBeenLastCalledWith('1', expect.objectContaining({ date_from: '2024-01-01' }));
  });

  it('names the two date filters so "from" and "to" can be told apart', () => {
    setup();
    render(<TransactionsPage />);
    expect(toolbarDateInputs().map((input) => input.getAttribute('aria-label'))).toEqual(['Du', 'Au']);
  });
});
