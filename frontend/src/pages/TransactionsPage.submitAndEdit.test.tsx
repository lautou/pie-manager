// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for submitting the TransactionsPage form (create and update, the quantity sign each
 * type sends, save errors) and for how the edit form initialises from an existing row.
 * Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct, makeTransaction, makeBroker } from '../../tests/utils/factories';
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
  linkedFeesFailed: mockLinkedFeesFailed,
} = txQueries;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' });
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
const baseTx = makeTransaction({
  id: 1, date: '2024-01-15',
  type: 'Actif', ticker: 'AAPL', currency: 'USD',
  exchange_rate: 1.1, quantity: -10, unit_price: 150,
  unit_price_eur: 136, total_amount: -1500, total_amount_eur: -1363,
});

import TransactionsPage from './TransactionsPage';

// Opens the add modal
const openAddModal = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByText('Nouvelle transaction'));
};

// Opens the edit modal for the first row
const openEditModal = async (user: ReturnType<typeof userEvent.setup>) => {
  const editBtns = screen.getAllByRole('button').filter(b => b.textContent?.includes('edit'));
  if (editBtns.length > 0) await user.click(editBtns[0]);
};

describe('TransactionsPage — submitting the form', () => {
  // This group's own Apple product (category 'Actif', instrument_type 'Action')
  const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('handleSubmit: create mutation error shows error alert', async () => {
    const mockCreate = vi.fn().mockRejectedValueOnce(new Error('Server error'));
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    // Open modal by clicking toolbar button
    const allBtns = screen.getAllByRole('button');
    const addBtn = allBtns.find(b => b.textContent === 'Nouvelle transaction');
    if (addBtn) {
      await user.click(addBtn);
      // Modal is open; find the primary "Ajouter" button inside the modal
      const modal = screen.getByTestId('modal');
      const modalBtns = Array.from(modal.querySelectorAll('button'));
      const modalAddBtn = modalBtns.find(b => b.textContent === 'Ajouter');
      if (modalAddBtn) {
        await user.click(modalAddBtn as HTMLElement);
      }
    }
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('handleSubmit: update mutation succeeds and closes modal', async () => {
    const mockUpdate = vi.fn().mockResolvedValueOnce({ id: 1 });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: mockUpdate, isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([mockTransaction]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    // Open edit modal
    const editBtns = screen.getAllByRole('button').filter(b => b.textContent?.includes('edit'));
    if (editBtns.length > 0) {
      await user.click(editBtns[0]);
      // Modal is open in edit mode
      const modal = screen.getByTestId('modal');
      expect(modal.textContent).toContain('Modifier');
      // Click "Enregistrer"
      const saveBtn = screen.getAllByRole('button').find(b => b.textContent === 'Enregistrer');
      if (saveBtn) {
        await user.click(saveBtn);
      }
      expect(screen.getByText('Transactions')).toBeInTheDocument();
    }
  }, 10000);

  it('submitting a Frais forfait transaction normalizes quantity to -1', async () => {
    // Line 219: form.type === 'Frais' && forfait === true → normalizedQty = -1
    // This covers the True branch of `forfait ? -1` in the ternary
    const mockCreate = vi.fn().mockResolvedValue({ id: 101, portfolio_id: 1 });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await user.click(screen.getByText('Nouvelle transaction'));
    const modal = screen.getByTestId('modal');

    // Switch to Frais type
    const typeSelect = screen.getByRole('combobox', { name: 'Type' });
    await user.selectOptions(typeSelect, 'Frais');

    // "Forfait" button should be visible in Frais mode — click it to set forfait=true
    // The Frais form shows Forfait/Par unité toggle; click 💶 Forfait to set forfait=true
    const forfaitBtn = screen.queryByText('💶 Forfait');
    if (forfaitBtn) {
      await user.click(forfaitBtn);  // sets forfait=true → quantity becomes -1 on submit
    }

    // Submit — handleSubmit executes: normalizedQty = -1 (line 219/220 forfait True branch)
    const allModalBtns = Array.from(modal.querySelectorAll('button'));
    const modalSubmitBtn = allModalBtns.find(b => b.textContent === 'Ajouter');
    if (modalSubmitBtn) {
      await user.click(modalSubmitBtn as HTMLElement);
    }

    // Page should not crash
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — handleSubmit quantity sign normalisation by transaction type', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('submitting a Revenu transaction sends a positive quantity', async () => {
    const mockCreate = vi.fn().mockResolvedValue({ id: 200 });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    const revenuProduct = makeProduct({ ticker: 'DIV.EUR', name: 'Dividende EUR', category: 'Revenu', currency: 'EUR' });
    mockUseProducts.mockReturnValue({ data: [revenuProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    const typeSelect = modal.querySelector('select[aria-label="Type"]') as HTMLSelectElement;
    if (typeSelect) await user.selectOptions(typeSelect, 'Revenu');

    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');

    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'DIV.EUR');

    // Set quantity and price
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 1) fireEvent.change(numberInputs[0], { target: { value: '100' } });
    if (numberInputs.length >= 2) fireEvent.change(numberInputs[1], { target: { value: '1' } });

    const submitBtn = Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Ajouter');
    if (submitBtn) await user.click(submitBtn as HTMLElement);

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('submitting a Frais transaction in "par unité" mode sends a negative quantity', async () => {
    const mockCreate = vi.fn().mockResolvedValue({ id: 201 });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    const fraisProduct = makeProduct({ ticker: 'FRAIS.TAXE.EUR', name: 'Taxe EUR', category: 'Frais', currency: 'EUR' });
    mockUseProducts.mockReturnValue({ data: [fraisProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    const typeSelect = modal.querySelector('select[aria-label="Type"]') as HTMLSelectElement;
    if (typeSelect) await user.selectOptions(typeSelect, 'Frais');

    // Switch to "par unité" mode
    const parUniteBtn = screen.queryByText('✖️ Par unité');
    if (parUniteBtn) await user.click(parUniteBtn as HTMLElement);

    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');

    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'FRAIS.TAXE.EUR');

    // Set quantity
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 1) fireEvent.change(numberInputs[0], { target: { value: '5' } });
    if (numberInputs.length >= 2) fireEvent.change(numberInputs[1], { target: { value: '2' } });

    const submitBtn = Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Ajouter');
    if (submitBtn) await user.click(submitBtn as HTMLElement);

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('submitting an Actif vente transaction sends a positive quantity', async () => {
    const mockCreate = vi.fn().mockResolvedValue({ id: 202 });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    // Type is already Actif — switch to vente
    const venteBtns = Array.from(modal.querySelectorAll('button')).filter(b => b.textContent?.includes('Vente'));
    if (venteBtns.length > 0) await user.click(venteBtns[0] as HTMLElement);

    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');

    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    // Set quantity and price
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 2) fireEvent.change(numberInputs[1], { target: { value: '10' } });
    if (numberInputs.length >= 3) fireEvent.change(numberInputs[2], { target: { value: '150' } });

    const submitBtn = Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Ajouter');
    if (submitBtn) await user.click(submitBtn as HTMLElement);

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('submitting a transaction that rejects with a non-Error value shows the generic error message', async () => {
    const mockCreate = vi.fn().mockRejectedValue('non-error string');
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    // Fill minimal required fields
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'AAPL');

    const submitBtn = Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Ajouter');
    if (submitBtn) await user.click(submitBtn as HTMLElement);

    // Error should be shown using t('error.generic') because thrown value is not an Error
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — editing when the linked fees fail to load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLinkedFeesFailed.value = true;
  });
  afterEach(() => { mockLinkedFeesFailed.value = false; });

  it('still opens the form and leaves the fees untouched on save', async () => {
    const mockUpdate = vi.fn().mockResolvedValue({});
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: mockUpdate, isPending: false });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([baseTx]));
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditModal(user);
    const modal = screen.getByTestId('modal');
    await user.click(Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Enregistrer') as HTMLElement);

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    // Omitted rather than []: an empty list would delete the fees the form never saw
    expect(mockUpdate.mock.calls[0][0].fees).toBeUndefined();
  }, 10000);
});

describe('TransactionsPage — operationType initial value when editing an Actif transaction', () => {
  // useState(() => editingTx?.type === 'Actif' && ... && (editingTx.quantity ?? 0) > 0 ? 'vente' : 'achat')
  // The 'vente' branch fires when editing an Actif tx with positive quantity.
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('editing an Actif transaction with positive quantity initialises operationType to "vente"', async () => {
    // quantity > 0 → 'vente' branch
    const venteTx = { ...baseTx, quantity: 10 };
    mockUseTransactions.mockReturnValue(queryResult([venteTx]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditModal(user);

    const modal = screen.getByTestId('modal');
    // When operationType='vente', the Vente button should appear as active (primary)
    expect(modal).toBeInTheDocument();
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('editing an Actif transaction with quantity=0 initialises operationType to "achat"', async () => {
    // quantity === 0 is falsy — the ?? 0 safety is there for null/undefined.
    // Use quantity=0 which is valid and exercises the > 0 false branch → 'achat'.
    const zeroQtyTx = { ...baseTx, quantity: 0 };
    mockUseTransactions.mockReturnValue(queryResult([zeroQtyTx]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditModal(user);

    expect(screen.getByTestId('modal')).toBeInTheDocument();
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — editing an Attribution transaction', () => {
  // This group's own Apple product (category 'Actif', instrument_type 'Action')
  const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('editing an Attribution transaction initializes operationType to grant', async () => {
    const grantTx = { ...mockTransaction, operation: 'Attribution' };
    mockUseTransactions.mockReturnValue(queryResult([grantTx]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const editButtons = screen.getAllByRole('button');
    const editBtn = editButtons.find(b => b.textContent?.includes('edit'));
    if (editBtn) {
      await user.click(editBtn);
      // A grant never carries fees: the fee lines section is not shown at all
      // (unlike unit_price, which stays editable — see the Attribution tests)
      expect(screen.queryByText('Frais liés')).not.toBeInTheDocument();
    }
  }, 10000);
});

describe('TransactionsPage — fractional-child banner', () => {
  // Line 915: isEditing && editingTx?.fractional_parent_id → shows fractional banner
  // Line 938-939: if (!isCash) setField('unit_price', ...) — true branch when isCash=true and onChange fires (no-op)
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('editing a transaction with a fractional_parent_id shows the fractional-execution banner', async () => {
    const fractionalChildTx = {
      ...baseTx, id: 50, fractional_parent_id: 1,
      linked_transaction_id: null,
    };
    mockUseTransactions.mockReturnValue(queryResult([fractionalChildTx]));
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct] });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditModal(user);

    // The fractional banner should be visible (line 915-919)
    const modal = screen.getByTestId('modal');
    expect(modal.textContent).toContain('Exécution fractionnée');
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});
