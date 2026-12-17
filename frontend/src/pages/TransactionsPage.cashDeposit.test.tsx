// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's direct cash movements: an Actif row on a cash product in the
 * account's currency (deposit/withdrawal toggle), editing a cash withdrawal, the withdrawal fee
 * line and the first-withdrawal-of-the-month note, and the ECB rate button.
 * Shared setup: tests/utils/transactions-page-mocks.tsx and transactions-form-actions.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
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
  modalInput,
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
  formatDate: (iso: string) => iso,
}));
vi.mock('../api/queries', () => ({
  ...transactionsQueriesMock(),
  fetchEcbRate: () => Promise.resolve({ currency: 'USD', rate: 0.8, ecb_value: 1.25, ecb_date: '2026-02-27' }),
}));

const {
  useTransactions: mockUseTransactions,
  useBrokers: mockUseAccounts,
  useProducts: mockUseProducts,
} = txQueries;

import TransactionsPage from './TransactionsPage';

// The DB stores a Dépôt/Retrait as type='Actif' + a LIQUIDITE.* ticker
const cashDepotTx = makeTransaction({
  id: 99, date: '2024-01-01',
  type: 'Actif', ticker: 'LIQUIDITE.EURO', currency: 'EUR',
  exchange_rate: 1.0, quantity: 100, unit_price: 1.0,
  unit_price_eur: 1.0, total_amount: 100, total_amount_eur: 100,
});
const eurAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const cashProduct = makeProduct({ ticker: 'LIQUIDITE.EURO', name: 'Liquidités EUR', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });

beforeEach(() => {
  vi.clearAllMocks();
  mockUseTransactions.mockReturnValue(queryResult([cashDepotTx]));
  mockUseAccounts.mockReturnValue({ data: [eurAccount] });
  mockUseProducts.mockReturnValue({ data: [cashProduct] });
});

/** Renders the page and opens the add modal with account 1 selected. */
async function renderAddModal() {
  const mutations = mockTransactionMutations();
  const user = userEvent.setup({ delay: null });
  render(<TransactionsPage />);
  const modal = await openAddModal(user);
  await selectInModal(user, modal, 'Compte', '1');
  return { user, modal, ...mutations };
}

/** renderAddModal, switched to a Dépôt/Retrait withdrawal. */
async function renderWithdrawalForm() {
  const rendered = await renderAddModal();
  const { user, modal } = rendered;
  await selectInModal(user, modal, 'Type', 'Dépôt/Retrait');
  // Scoped to the modal: the table's "Sens" column renders "Retrait" for a withdrawal row
  await user.click(within(modal).getByRole('button', { name: 'Retrait' }));
  return rendered;
}

describe('TransactionsPage — Actif row on a cash product in the account\'s currency', () => {
  // A cash product outside the LIQUIDITE.* tickers stays selectable on an Actif row; in the
  // account's currency it is a direct cash movement with its own deposit/withdrawal toggle.
  const directCash = makeProduct({ ticker: 'CASH.EUR', name: 'Compte espèces', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });

  it('shows the deposit/withdrawal toggle instead of Achat/Vente and sends a withdrawal as a negative quantity', async () => {
    mockUseProducts.mockReturnValue({ data: [cashProduct, directCash] });
    const { user, modal, create } = await renderAddModal();
    await selectInModal(user, modal, 'Ticker', 'CASH.EUR');

    expect(within(modal).queryByRole('button', { name: '📈 Vente' })).not.toBeInTheDocument();
    await user.click(within(modal).getByRole('button', { name: 'Retrait' }));
    changeModalInput(modal, 'tx-quantity', '500');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'Actif', ticker: 'CASH.EUR', quantity: -500, operation: undefined,
    }));
  }, 10000);
});

describe('TransactionsPage — editing a cash withdrawal', () => {
  it('starts in withdrawal mode and keeps the quantity negative on submit', async () => {
    const { update } = mockTransactionMutations();
    mockUseTransactions.mockReturnValue(queryResult([{ ...cashDepotTx, id: 100, quantity: -50 }]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openEditModal(user);
    // Shown unsigned, the direction carries the sign
    expect(modalInput(modal, 'tx-depot-montant')).toHaveValue(50);
    await submitModal(user, modal);

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: 100, ticker: 'LIQUIDITE.EURO', quantity: -50 }));
  }, 10000);
});

describe('TransactionsPage — ECB rate button', () => {
  it('fills the exchange rate of a USD trade on request', async () => {
    mockUseProducts.mockReturnValue({ data: [cashProduct,
      makeProduct({ ticker: 'STKU', name: 'STKU', category: 'Actif', instrument_type: 'Action', currency: 'USD' })] });
    const { user, modal } = await renderAddModal();
    await selectInModal(user, modal, 'Ticker', 'STKU');
    await user.click(within(modal).getByRole('button', { name: 'Taux BCE du jour' }));
    expect(await screen.findByText(/1 EUR = 1.25$/)).toBeInTheDocument();
    expect(modalInput(modal, 'tx-exchange')).toHaveValue(0.8);
  }, 10000);
});

describe('TransactionsPage — Dépôt/Retrait withdrawal fee', () => {
  it('sends the withdrawal fee typed on its fee line', async () => {
    mockUseAccounts.mockReturnValue({ data: [{ ...eurAccount, withdrawal_fee_eur: 2.5 }] });
    const { user, modal, create } = await renderWithdrawalForm();
    changeModalInput(modal, 'tx-depot-montant', '200');
    const feeAmount = within(modal).getByRole('spinbutton', { name: 'Montant du frais' });
    await user.clear(feeAmount);
    await user.type(feeAmount, '5');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      quantity: -200, fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 5 }],
    }));
  }, 10000);

  it.each([
    { name: 'shows the "2ème retrait" note when a withdrawal already happened this month', monthTxs: [{ ...cashDepotTx, id: 101, quantity: -100 }], note: '2ème retrait+ du mois' },
    { name: 'shows the "1er retrait" note when no withdrawal happened yet this month', monthTxs: [], note: '1er retrait du mois — gratuit' },
  ])('$name', async ({ monthTxs, note }) => {
    mockUseAccounts.mockReturnValue({ data: [{ ...eurAccount, withdrawal_first_free: true }] });
    // The mock serves the same rows to the table and to this month's withdrawals
    mockUseTransactions.mockReturnValue(queryResult(monthTxs));
    const { modal } = await renderWithdrawalForm();

    expect(modal).toHaveTextContent(note);
  }, 10000);
});
