// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for submitting the TransactionsPage form (create and update, the quantity sign each
 * type sends, save errors) and for how the edit form initialises from an existing row.
 * Shared setup: tests/utils/transactions-page-mocks.tsx and transactions-form-actions.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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
import {
  changeModalInput,
  mockTransactionMutations,
  openAddModal,
  openEditModal,
  selectInModal,
  submitModal,
} from '../../tests/utils/transactions-form-actions';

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
  linkedFeesFailed: mockLinkedFeesFailed,
} = txQueries;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });
const fraisProduct = makeProduct({ ticker: 'FRAIS.TAXE.EUR', name: 'Taxe EUR', category: 'Frais', currency: 'EUR' });
const revenuProduct = makeProduct({ ticker: 'DIV.EUR', name: 'Dividende EUR', category: 'Revenu', currency: 'EUR' });
// A 10-share AAPL buy in USD
const baseTx = makeTransaction({
  id: 1, date: '2024-01-15',
  type: 'Actif', ticker: 'AAPL', currency: 'USD',
  exchange_rate: 1.1, quantity: -10, unit_price: 150,
  unit_price_eur: 136, total_amount: -1500, total_amount_eur: -1363,
});

import TransactionsPage from './TransactionsPage';

type User = ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  vi.clearAllMocks();
  mockUseAccounts.mockReturnValue({ data: [mockAccount] });
  mockUseProducts.mockReturnValue({ data: [mockProduct, fraisProduct, revenuProduct] });
  mockUseTransactions.mockReturnValue(queryResult([]));
});

/** Renders the page and opens the add modal. */
async function renderAddModal() {
  const user = userEvent.setup({ delay: null });
  render(<TransactionsPage />);
  const modal = await openAddModal(user);
  return { user, modal };
}

/** Renders the page with `tx` as its only row and opens its edit modal. */
async function renderEditModal(tx: typeof baseTx) {
  mockUseTransactions.mockReturnValue(queryResult([tx]));
  const user = userEvent.setup({ delay: null });
  render(<TransactionsPage />);
  const modal = await openEditModal(user);
  return { user, modal };
}

/** Fills a new row on account 1 with `ticker`, `quantity` and `unitPrice`. */
async function fillRow(user: User, modal: HTMLElement, ticker: string, quantity: string, unitPrice: string) {
  await selectInModal(user, modal, 'Compte', '1');
  await selectInModal(user, modal, 'Ticker', ticker);
  changeModalInput(modal, 'tx-quantity', quantity);
  changeModalInput(modal, 'tx-unit-price', unitPrice);
}

describe('TransactionsPage — creating and updating', () => {
  it('shows the API error detail in the modal when creating fails', async () => {
    mockTransactionMutations({ create: vi.fn().mockRejectedValue({ response: { data: { detail: 'Server error' } } }) });
    const { user, modal } = await renderAddModal();
    await fillRow(user, modal, 'AAPL', '10', '150');
    await submitModal(user, modal);

    expect(await within(modal).findByRole('alert')).toHaveTextContent('Server error');
    expect(screen.getByRole('dialog')).toBe(modal);
  }, 10000);

  it('shows the generic error message when creating rejects with a non-Error value', async () => {
    mockTransactionMutations({ create: vi.fn().mockRejectedValue('non-error string') });
    const { user, modal } = await renderAddModal();
    await fillRow(user, modal, 'AAPL', '10', '150');
    await submitModal(user, modal);

    expect(await within(modal).findByRole('alert')).toHaveTextContent('Une erreur est survenue');
  }, 10000);

  it('sends the edited row to the update mutation and closes the modal', async () => {
    const { update } = mockTransactionMutations();
    const { user, modal } = await renderEditModal(baseTx);
    expect(modal).toHaveTextContent('Modifier la transaction');
    await submitModal(user, modal);

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      id: 1, ticker: 'AAPL', currency: 'USD', exchange_rate: 1.1, quantity: -10, unit_price: 150, operation: 'Achat',
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  }, 10000);
});

describe('TransactionsPage — quantity sign sent for each transaction type', () => {
  it('submitting a flat Frais transaction sends quantity -1', async () => {
    const { create } = mockTransactionMutations();
    const { user, modal } = await renderAddModal();
    // A new Frais row starts in flat-fee mode, its quantity still 0
    await selectInModal(user, modal, 'Type', 'Frais');
    await selectInModal(user, modal, 'Compte', '1');
    await selectInModal(user, modal, 'Ticker', 'FRAIS.TAXE.EUR');
    changeModalInput(modal, 'tx-unit-price', '12.5');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'Frais', ticker: 'FRAIS.TAXE.EUR', quantity: -1, unit_price: 12.5,
    }));
  }, 10000);

  it('submitting a Frais transaction in "par unité" mode sends a negative quantity', async () => {
    const { create } = mockTransactionMutations();
    const { user, modal } = await renderAddModal();
    await selectInModal(user, modal, 'Type', 'Frais');
    await user.click(within(modal).getByRole('button', { name: '✖️ Par unité' }));
    await fillRow(user, modal, 'FRAIS.TAXE.EUR', '5', '2');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'Frais', ticker: 'FRAIS.TAXE.EUR', quantity: -5, unit_price: 2,
    }));
  }, 10000);

  it('submitting a Revenu transaction sends a positive quantity', async () => {
    const { create } = mockTransactionMutations();
    const { user, modal } = await renderAddModal();
    await selectInModal(user, modal, 'Type', 'Revenu');
    await fillRow(user, modal, 'DIV.EUR', '100', '1');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'Revenu', ticker: 'DIV.EUR', quantity: 100, unit_price: 1,
    }));
  }, 10000);

  it('submitting an Actif vente transaction sends a positive quantity', async () => {
    const { create } = mockTransactionMutations();
    const { user, modal } = await renderAddModal();
    await user.click(within(modal).getByRole('button', { name: '📈 Vente' }));
    await fillRow(user, modal, 'AAPL', '10', '150');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'Actif', ticker: 'AAPL', quantity: 10, unit_price: 150, operation: 'Vente',
    }));
  }, 10000);
});

describe('TransactionsPage — editing when the linked fees fail to load', () => {
  beforeEach(() => { mockLinkedFeesFailed.value = true; });
  afterEach(() => { mockLinkedFeesFailed.value = false; });

  it('still opens the form and leaves the fees untouched on save', async () => {
    const { update } = mockTransactionMutations();
    const { user, modal } = await renderEditModal(baseTx);
    await submitModal(user, modal);

    await waitFor(() => expect(update).toHaveBeenCalled());
    // Omitted rather than []: an empty list would delete the fees the form never saw
    expect(update.mock.calls[0][0].fees).toBeUndefined();
  }, 10000);
});

describe('TransactionsPage — Achat/Vente/Attribution when editing an Actif transaction', () => {
  it.each([
    { name: 'a positive quantity starts as a sale', quantity: 10, sent: { operation: 'Vente', quantity: 10 } },
    // A zero buy is sent as -0: only the operation tells the two apart
    { name: 'a zero quantity starts as a buy', quantity: 0, sent: { operation: 'Achat' } },
  ])('$name', async ({ quantity, sent }) => {
    const { update } = mockTransactionMutations();
    const { user, modal } = await renderEditModal({ ...baseTx, quantity });
    await submitModal(user, modal);

    expect(update).toHaveBeenCalledWith(expect.objectContaining(sent));
  }, 10000);

  it('an Attribution starts as a grant: no fee lines, and saved as an Attribution without fees', async () => {
    const { update } = mockTransactionMutations();
    const { user, modal } = await renderEditModal({ ...baseTx, operation: 'Attribution' });
    // A grant never carries fees: the fee lines section is not shown at all
    expect(within(modal).queryByText('Frais liés')).not.toBeInTheDocument();
    await submitModal(user, modal);

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ operation: 'Attribution', quantity: -10, fees: [] }));
  }, 10000);
});

describe('TransactionsPage — fractional-child banner', () => {
  it('editing a transaction with a fractional_parent_id shows the fractional-execution banner', async () => {
    mockTransactionMutations();
    const { modal } = await renderEditModal({ ...baseTx, id: 50, fractional_parent_id: 1 });

    expect(modal).toHaveTextContent('Exécution fractionnée');
  }, 10000);
});
