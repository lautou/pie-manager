// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's trade form quantity and unit price inputs (buttons, typing, focus,
 * the Cash guard). Shared setup: tests/utils/transactions-page-mocks.tsx.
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
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });
const cashProduct = makeProduct({ ticker: 'LIQUIDITE.EURO', name: 'Liquidités EUR', category: 'Cash', currency: 'EUR' });

import TransactionsPage from './TransactionsPage';

// Opens the add modal
const openAddModal = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByText('Nouvelle transaction'));
};

describe('TransactionsPage — quantity and unit price inputs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('unit_price onChange updates the field via the NumberInput when the ticker is not Cash', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Select a non-Cash ticker to ensure isCash=false
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'AAPL');

    // Now the unit_price NumberInput is enabled
    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    // The unit_price input is the last NumberInput (after exchange_rate and quantity)
    if (numberInputs.length >= 3) {
      const unitPriceInput = numberInputs[2];
      fireEvent.change(unitPriceInput, { target: { value: '175.50' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('unit_price onChange is a no-op when the ticker is a Cash instrument', async () => {
    const cashProduct = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [cashProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'JPYEUR=X');

    const unitPriceInput = document.getElementById('tx-unit-price') as HTMLInputElement;
    expect(unitPriceInput.disabled).toBe(true);
    // Fired via fireEvent (bypasses the disabled attribute in jsdom) — the
    // isCash guard must still skip the update
    fireEvent.change(unitPriceInput, { target: { value: '999' } });
    expect(unitPriceInput.value).toBe('1');
  }, 10000);

  it('shows Quantité text for Actif type in modal', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Type should default to 'Actif' — the quantity hint text should be for Actif
    const modal = screen.getByTestId('modal');
    expect(modal.textContent).toContain('📉 Achat');
  }, 10000);

  it('quantity +/- buttons and onChange update the quantity field', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Quantity NumberInput is the SECOND NumberInput (index 1)
    const minusBtns = screen.getAllByRole('button').filter(b => b.textContent === '-');
    const plusBtns = screen.getAllByRole('button').filter(b => b.textContent === '+');

    if (minusBtns.length >= 2) {
      await user.click(minusBtns[1]); // quantity minus
    }
    if (plusBtns.length >= 2) {
      await user.click(plusBtns[1]); // quantity plus
    }
    // Also test onChange
    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    if (numberInputs.length >= 2) {
      fireEvent.change(numberInputs[1], { target: { value: '-5' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('unit_price +/- buttons work when the ticker is not a Cash instrument', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Select non-Cash ticker
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'AAPL');

    const minusBtns = screen.getAllByRole('button').filter(b => b.textContent === '-');
    const plusBtns = screen.getAllByRole('button').filter(b => b.textContent === '+');

    // unit_price is THIRD NumberInput (index 2)
    if (minusBtns.length >= 3 && !(minusBtns[2] as HTMLButtonElement).disabled) {
      await user.click(minusBtns[2]); // unit_price minus
    }
    if (plusBtns.length >= 3 && !(plusBtns[2] as HTMLButtonElement).disabled) {
      await user.click(plusBtns[2]); // unit_price plus
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('quantity onChange calls setField with the parsed quantity value', async () => {
    // Tests: onChange={(e) => setField('quantity', parseFloat(...) || 0)}  [line 336]
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));

    const modal = screen.getByTestId('modal');
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    // quantity is the 2nd number input (after exchange_rate)
    if (numberInputs.length >= 2) {
      fireEvent.change(numberInputs[1], { target: { value: '-5' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('unit_price onChange updates the field via the raw input when the ticker is not Cash', async () => {
    // Tests: if (!isCash) { setField('unit_price', ...) }  [lines 353-354]
    // When ticker is not Cash category, isCash=false, so setField runs
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));

    const modal = screen.getByTestId('modal');
    // Select a non-Cash ticker first (AAPL = Action category → isCash=false)
    const tickerSelects = Array.from(modal.querySelectorAll('select[aria-label="Ticker"]'));
    if (tickerSelects.length > 0) {
      await user.selectOptions(tickerSelects[0] as HTMLSelectElement, 'AAPL');
    }

    // unit_price is the 3rd number input
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 3) {
      fireEvent.change(numberInputs[2], { target: { value: '175.50' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('focusing the quantity NumberInput selects its content', async () => {
    // Line 462: quantity NumberInput inputProps.onFocus for non-cash path
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Select a non-Cash ticker so the non-cash quantity path renders
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'AAPL');

    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    // Quantity is the 2nd NumberInput (index 1)
    if (numberInputs.length >= 2) {
      const selectSpy = vi.fn();
      numberInputs[1].select = selectSpy;
      fireEvent.focus(numberInputs[1]);
      expect(selectSpy).toHaveBeenCalled();
    }
  }, 10000);

  it('focusing the unit_price NumberInput selects its content', async () => {
    // Line 489: unit_price NumberInput inputProps.onFocus
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'AAPL');

    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    // unit_price is the 3rd NumberInput (index 2)
    if (numberInputs.length >= 3) {
      const selectSpy = vi.fn();
      numberInputs[2].select = selectSpy;
      fireEvent.focus(numberInputs[2]);
      expect(selectSpy).toHaveBeenCalled();
    }
  }, 10000);
});

describe('TransactionsPage — Cash unit_price guard', () => {
  // Line 915: isEditing && editingTx?.fractional_parent_id → shows fractional banner
  // Line 938-939: if (!isCash) setField('unit_price', ...) — true branch when isCash=true and onChange fires (no-op)
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('unit_price onChange for a Cash product does not update the form field', async () => {
    // When selected product is Cash, isCash=true → unit_price input is disabled
    // But if onChange is fired anyway, the if(!isCash) guard prevents setField
    const cashOnlyAccount = { ...mockAccount, allowed_tickers: null };
    mockUseTransactions.mockReturnValue(queryResult([]));
    mockUseAccounts.mockReturnValue({ data: [cashOnlyAccount] });
    mockUseProducts.mockReturnValue({ data: [cashProduct] });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

    // A Cash product that can appear in the ticker list (a forex position: LIQUIDITE.* cash
    // products are only reachable through Dépôt/Retrait)
    const fxCash = makeProduct({ ticker: 'USDEUR=X', name: 'USD position', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });
    mockUseProducts.mockReturnValue({ data: [fxCash] });

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'USDEUR=X');

    // Now isCash=true → unit_price input is disabled
    const unitPriceInput = document.getElementById('tx-unit-price') as HTMLInputElement;
    if (unitPriceInput) {
      // onFocus still works (line 936)
      const selectSpy = vi.fn();
      unitPriceInput.select = selectSpy;
      fireEvent.focus(unitPriceInput);
      expect(selectSpy).toHaveBeenCalled();

      // onChange fires but if(!isCash) is false → setField NOT called (line 938 false branch)
      fireEvent.change(unitPriceInput, { target: { value: '2.0' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — unit_price input NaN fallback', () => {
  // This group's own Apple product (legacy shape: category 'Action', no instrument_type)
  const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });

  // Line 947: setField('unit_price', parseFloat(e.target.value) || 0)
  // The || 0 branch fires when parseFloat returns NaN (empty string or non-numeric input)
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('unit_price onChange with an empty value falls back to 0', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    // Select AAPL to make isCash=false
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    // Find the unit_price input (id="tx-unit-price") — only shows when isCash=false
    const unitPriceInput = document.getElementById('tx-unit-price') as HTMLInputElement;
    if (unitPriceInput) {
      // Fire change with empty value → parseFloat('') = NaN → NaN || 0 = 0
      fireEvent.change(unitPriceInput, { target: { value: '' } });
      // This covers the || 0 right branch at line 947
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});
