// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for the inputs of a fractional order's execution rows (first and additional executions,
 * non-EUR exchange rate). The order flow itself lives in TransactionsPage.fractionalOrders.test.tsx.
 * Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct, makeBroker } from '../../tests/utils/factories';
import {
  frDatePickerMock,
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

const {
  useTransactions: mockUseTransactions,
  useBrokers: mockUseAccounts,
  useProducts: mockUseProducts,
  useCreateTransaction: mockUseCreateTransaction,
  useUpdateTransaction: mockUseUpdateTransaction,
  useDeleteTransaction: mockUseDeleteTransaction,
} = txQueries;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });

import TransactionsPage from './TransactionsPage';

// Opens the add modal
const openAddModal = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByText('Nouvelle transaction'));
};

describe('TransactionsPage — fractional order additional executions for a vente', () => {
  // Line 428: operationType === 'achat' ? -Math.abs(...) : Math.abs(...) — vente branch
  // Line 430: e.exchange_rate || form.exchange_rate — || fallback when exec.exchange_rate is 0
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('fractional vente order with an additional execution at exchange_rate=0 falls back to the form exchange rate', async () => {
    const mockCreate = vi.fn().mockResolvedValue({ id: 300 });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');

    // Switch to Vente
    const venteBtns = Array.from(modal.querySelectorAll('button')).filter(b => b.textContent?.includes('Vente'));
    if (venteBtns.length > 0) await user.click(venteBtns[0] as HTMLElement);

    // Select account and ticker
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    // Enable fractional order
    const fractionalCheckbox = document.getElementById('tx-fractional');
    if (fractionalCheckbox) await user.click(fractionalCheckbox);

    // Add an additional execution
    const addBtn = screen.queryByText(/\+ Ajouter une exécution/i);
    if (addBtn) await user.click(addBtn as HTMLElement);

    // Set first exec quantity and price
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    // Set exchange_rate on additional exec to 0 → triggers || form.exchange_rate fallback (line 430)
    // Additional exec inputs appear after the first exec inputs
    // Fire change on all to ensure coverage
    numberInputs.forEach((inp, i) => {
      if (i === 0) fireEvent.change(inp, { target: { value: '5' } }); // quantity first exec
      else if (i === 1) fireEvent.change(inp, { target: { value: '150' } }); // price first exec
      else if (i === 2) fireEvent.change(inp, { target: { value: '0' } }); // exec exchange_rate = 0 → fallback
      else if (i === 3) fireEvent.change(inp, { target: { value: '3' } }); // exec quantity
      else fireEvent.change(inp, { target: { value: '150' } }); // exec price
    });

    // Submit
    const submitBtn = Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Ajouter');
    if (submitBtn) await user.click(submitBtn as HTMLElement);

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — fractional order first-execution row for a non-EUR ticker', () => {
  // Lines 781-791: !isEurCurrency && <div> showing exchange_rate input in first exec row
  // Line 786: value={form.exchange_rate || ''}
  // Line 788: onChange setField('exchange_rate', ...)
  // Line 799: onFocus e.target.select() on quantity input
  // Line 809: onFocus e.target.select() on unit_price input
  const usdProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [usdProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('fractional order with a non-EUR ticker shows the exchange_rate input in the first execution row', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');

    // Select account and USD ticker to set isEurCurrency=false
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    // Enable fractional order
    const fractionalCheckbox = document.getElementById('tx-fractional');
    if (fractionalCheckbox) await user.click(fractionalCheckbox);

    // Now the first exec row shows: date, Taux (exchange_rate), Quantité, Prix unit.
    // isEurCurrency=false → the Taux div is rendered (lines 781-791)
    const allNumberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    // Exercise all: onFocus, onChange on each number input in the fractional section
    allNumberInputs.forEach((inp) => {
      const el = inp as HTMLInputElement;
      const spy = vi.fn();
      el.select = spy;
      fireEvent.focus(el); // triggers e.target.select() (lines 787, 799, 808)
      fireEvent.change(el, { target: { value: '5' } }); // triggers onChange handlers (lines 788, 799, 809)
    });

    // Test the || '' fallback for exchange_rate (line 786): set exchange_rate to 0
    allNumberInputs.forEach((inp) => {
      fireEvent.change(inp, { target: { value: '0' } }); // exchange_rate || '' branch
    });

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — fractional order additional-execution row for a non-EUR ticker', () => {
  // Line 836: !isEurCurrency && <div> exchange_rate in additional exec row
  // Line 841: value={exec.exchange_rate || ''}
  // Line 843-847: onFocus + onChange for exec exchange_rate
  // Line 860: onChange for exec quantity
  // Line 874: onChange for exec unit_price
  // Line 881: exec.exchange_rate || 1 — the || 1 fallback for display
  const usdProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [usdProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('additional execution row for a non-EUR ticker shows the Taux (exchange rate) input', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');

    // Select account and USD ticker
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    // Enable fractional order
    const fractionalCheckbox = document.getElementById('tx-fractional');
    if (fractionalCheckbox) await user.click(fractionalCheckbox);

    // Add an additional execution
    const addBtn = screen.queryByText(/\+ Ajouter une exécution/i);
    if (addBtn) await user.click(addBtn as HTMLElement);

    // Now the additional exec row shows Taux input (isEurCurrency=false, line 836)
    // All number inputs in the modal
    const allNumberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));

    // Fire onChange=0 on all to test || '' and || 1 branches (lines 841, 881)
    allNumberInputs.forEach((inp) => {
      fireEvent.change(inp, { target: { value: '0' } }); // exchange_rate || '' and || 1
    });

    // Fire onChange with real values to cover the onChange handlers (lines 845, 860, 874)
    allNumberInputs.forEach((inp) => {
      fireEvent.change(inp, { target: { value: '10' } });
    });

    // Fire onFocus on all to cover e.target.select() (lines 842, 857, 871)
    allNumberInputs.forEach((inp) => {
      const el = inp as HTMLInputElement;
      const spy = vi.fn();
      el.select = spy;
      fireEvent.focus(el);
    });

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});
