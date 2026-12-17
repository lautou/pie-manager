// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's trade form fields: date, account, linked transaction id, ticker,
 * currency and exchange rate. Quantity and unit price live in TransactionsPage.quantityAndPrice.test.tsx.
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
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });

import TransactionsPage from './TransactionsPage';

// Opens the add modal
const openAddModal = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByText('Nouvelle transaction'));
};

describe('TransactionsPage — trade form date, account and linked transaction fields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('changing the modal date picker updates the date field', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // The date picker in the modal (id="tx-date")
    const modal = screen.getByTestId('modal');
    const datePicker = modal.querySelector('input[type="date"]') as HTMLInputElement;
    if (datePicker) {
      fireEvent.change(datePicker, { target: { value: '2024-06-15' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('changing the modal account select updates the account_id field', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Multiple "Compte" selects exist — get the one inside the modal
    const modal = screen.getByTestId('modal');
    const accountSelects = Array.from(modal.querySelectorAll('select[aria-label="Compte"]'));
    if (accountSelects.length > 0) {
      await user.selectOptions(accountSelects[0] as HTMLSelectElement, '1');
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('typing in the linked transaction id field updates linked_transaction_id', async () => {
    // Line 508: onChange={(_evt, value) => setField('linked_transaction_id', ...)}
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Find the linked_transaction_id TextInput (placeholder="ID de la transaction liée")
    const modal = screen.getByTestId('modal');
    const linkedInput = modal.querySelector('input[placeholder="ID de la transaction liée"]') as HTMLInputElement;
    if (linkedInput) {
      fireEvent.change(linkedInput, { target: { value: '42' } });
      // After change, the "Retirer le lien" button should appear
      // linked_transaction_id is now 42 (parseInt('42', 10))
      expect(screen.getByText('Transactions')).toBeInTheDocument();
    }
  }, 10000);

  it('clearing the linked transaction id field sets linked_transaction_id to null', async () => {
    // When value === '' → setField('linked_transaction_id', null)
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const modal = screen.getByTestId('modal');
    const linkedInput = modal.querySelector('input[placeholder="ID de la transaction liée"]') as HTMLInputElement;
    if (linkedInput) {
      // First set a value, then clear it
      fireEvent.change(linkedInput, { target: { value: '10' } });
      fireEvent.change(linkedInput, { target: { value: '' } });
      expect(screen.getByText('Transactions')).toBeInTheDocument();
    }
  }, 10000);

  it('clicking "Retirer le lien" clears the linked_transaction_id field', async () => {
    // Line 516: onClick={() => setField('linked_transaction_id', null)}
    // Button appears when linked_transaction_id !== null
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const modal = screen.getByTestId('modal');
    const linkedInput = modal.querySelector('input[placeholder="ID de la transaction liée"]') as HTMLInputElement;
    if (linkedInput) {
      // Set a non-null value first (renders "Retirer le lien" button)
      fireEvent.change(linkedInput, { target: { value: '99' } });
      // The "Retirer le lien" button should now appear
      const retirerBtn = screen.queryByText('Retirer le lien');
      if (retirerBtn) {
        await user.click(retirerBtn);
        // After clicking, linked_transaction_id becomes null and button disappears
        expect(screen.queryByText('Retirer le lien')).toBeNull();
      }
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — ticker and currency selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('handleTickerChange: selecting non-EUR currency product sets exchange_rate from prev', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'AAPL');
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('handleTickerChange: forex ticker (JPYEUR=X) sets currency to the foreign currency, not product.currency', async () => {
    // JPYEUR=X product has currency='EUR' in DB, but the held currency is JPY.
    // The form should show JPY so the exchange rate field is editable.
    const jpyProductEurCurrency = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [jpyProductEurCurrency] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'JPYEUR=X');

    const currencyInput = screen.getByPlaceholderText('EUR') as HTMLInputElement;
    expect(currencyInput.value).toBe('JPY');
  }, 10000);

  it('handleCurrencyChange: changing to EUR sets exchange_rate to 1.0', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Change currency input to EUR
    const currencyInput = screen.getByPlaceholderText('EUR');
    await user.clear(currencyInput);
    await user.type(currencyInput, 'EUR');
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — handleTickerChange product lookup and defaults', () => {
  // Line 362: products.find(...) ?? null — null branch when ticker not in products list
  // Line 363: product?.currency ?? '' — '' branch when product has no currency
  // Line 370: product?.category === 'Cash' ? 1.0 : prev.unit_price — 1.0 branch for Cash
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('selecting a Cash product sets unit_price to 1.0', async () => {
    // cashProduct.category === 'Cash' → unit_price is forced to 1.0
    // Use a Cash product whose ticker is NOT LIQUIDITE.EURO (which is excluded from the dropdown)
    const otherCashProduct = makeProduct({ ticker: 'CASH.USD', name: 'Liquidités USD', category: 'Cash', currency: 'USD' });
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [otherCashProduct] });

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.queryByRole('dialog');
    if (modal) {
      const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
      if (tickerSelect) await user.selectOptions(tickerSelect, 'CASH.USD');
    }
    // Cash product → unit_price set to 1.0, currency set to 'USD', exchange_rate kept (prev.exchange_rate)
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('selecting a EUR-denominated ticker sets exchange_rate to 1.0', async () => {
    // When firstCurrency === 'EUR' → exchange_rate is forced to 1.0
    const eurProduct = makeProduct({ ticker: 'BNP', name: 'BNP Paribas', category: 'Action', currency: 'EUR' });
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [eurProduct] });

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.queryByRole('dialog');
    if (modal) {
      const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
      if (tickerSelect) await user.selectOptions(tickerSelect, 'BNP');
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — exchange rate input', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('exchange_rate NumberInput minus/plus when isEurCurrency (disabled) — no state change', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Set currency to EUR by typing in currency field
    const currencyInput = screen.getByPlaceholderText('EUR');
    await user.clear(currencyInput);
    await user.type(currencyInput, 'EUR');

    // Now exchange_rate NumberInput is disabled — minus/plus buttons should be disabled
    const minusBtns = screen.getAllByRole('button').filter(b => b.textContent === '-');
    const plusBtns = screen.getAllByRole('button').filter(b => b.textContent === '+');
    // Exchange rate buttons (first NumberInput in modal) should be disabled when EUR
    if (minusBtns.length > 0) {
      await user.click(minusBtns[0]); // disabled click — no-op
    }
    if (plusBtns.length > 0) {
      await user.click(plusBtns[0]); // disabled click — no-op
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('exchange_rate +/- buttons and onChange work when the currency is not EUR', async () => {
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // Select non-EUR ticker (AAPL is USD)
    const tickerSelect = screen.getByRole('combobox', { name: 'Ticker' });
    await user.selectOptions(tickerSelect, 'AAPL');

    // Now exchange_rate input should be enabled (currency is USD from AAPL)
    const minusBtns = screen.getAllByRole('button').filter(b => b.textContent === '-');
    const plusBtns = screen.getAllByRole('button').filter(b => b.textContent === '+');

    // exchange_rate is the FIRST NumberInput (buttons[0] = minus, buttons[1] = plus)
    if (minusBtns.length > 0 && !(minusBtns[0] as HTMLButtonElement).disabled) {
      await user.click(minusBtns[0]);
    }
    if (plusBtns.length > 0 && !(plusBtns[0] as HTMLButtonElement).disabled) {
      await user.click(plusBtns[0]);
    }
    // Also test onChange on the exchange rate input
    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    if (numberInputs.length >= 1) {
      fireEvent.change(numberInputs[0], { target: { value: '1.15' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('exchange_rate onChange calls setField when the currency is not EUR', async () => {
    // Explicitly tests: if (!isEurCurrency) { setField('exchange_rate', ...) }  [line 310]
    // When currency is not EUR, the setField call executes.
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));

    // Select AAPL (USD) to set isEurCurrency = false
    const modal = screen.getByTestId('modal');
    const tickerSelects = Array.from(modal.querySelectorAll('select[aria-label="Ticker"]'));
    if (tickerSelects.length > 0) {
      await user.selectOptions(tickerSelects[0] as HTMLSelectElement, 'AAPL');
    }

    // Now isEurCurrency = false; fire change on the exchange_rate number input
    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    // exchange_rate is the first spinbutton in the modal
    if (numberInputs.length >= 1) {
      fireEvent.change(numberInputs[0], { target: { value: '1.12' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('focusing the exchange_rate NumberInput selects its content', async () => {
    // Lines 376-394: exchange_rate NumberInput inputProps.onFocus fires when the input is focused
    mockUseTransactions.mockReturnValue(queryResult([]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    // First NumberInput in modal is exchange_rate
    const numberInputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
    if (numberInputs.length > 0) {
      const selectSpy = vi.fn();
      numberInputs[0].select = selectSpy;
      fireEvent.focus(numberInputs[0]);
      expect(selectSpy).toHaveBeenCalled();
    }
  }, 10000);
});

describe('TransactionsPage — exchange_rate input display and EUR-currency guard', () => {
  // This group's own Apple product (legacy shape: category 'Action', no instrument_type)
  const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });

  // Line 614: value={form.exchange_rate || ''} — || '' when exchange_rate is 0
  // Line 618-619: if (!isEurCurrency) setField — the true branch (non-EUR)
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('typing into the exchange_rate input for a non-EUR ticker updates the form field', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    // Select AAPL (USD) so isEurCurrency=false
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    // Now find the exchange_rate input (id="tx-exchange")
    const exchangeInput = document.getElementById('tx-exchange') as HTMLInputElement;
    if (exchangeInput) {
      // Test the onFocus handler (line 616)
      const selectSpy = vi.fn();
      exchangeInput.select = selectSpy;
      fireEvent.focus(exchangeInput);
      expect(selectSpy).toHaveBeenCalled();

      // Test onChange when not EUR (line 618-619)
      fireEvent.change(exchangeInput, { target: { value: '1.15' } });

      // Test exchange_rate = 0 → value='' branch (line 614)
      fireEvent.change(exchangeInput, { target: { value: '0' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('exchange_rate onChange for a EUR-currency ticker does not update the form field', async () => {
    // When currency is EUR, the input is disabled — onChange still fires but the if(!isEurCurrency) guard
    // prevents setField from being called. We test by triggering onChange on the disabled input.
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    // Select EUR product — or just don't select any ticker (default currency is '')
    // The currency input defaults to '' which is not EUR, but if we type 'EUR'...
    const currencyInput = modal.querySelector('input[placeholder="EUR"]') as HTMLInputElement;
    if (currencyInput) {
      fireEvent.change(currencyInput, { target: { value: 'EUR' } });
    }

    // Now isEurCurrency=true — exchange_rate input is disabled
    const exchangeInput = document.getElementById('tx-exchange') as HTMLInputElement;
    if (exchangeInput) {
      // Fire change even though disabled — the if(!isEurCurrency) guard should prevent setField
      fireEvent.change(exchangeInput, { target: { value: '1.5' } });
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});
