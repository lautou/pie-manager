// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's Dépôt/Retrait form: switching to it, its direction toggle, amount,
 * date and fee inputs, and the quantity sign it submits. Editing a cash row and per-wallet deposits
 * live in TransactionsPage.cashDeposit.test.tsx and TransactionsPage.wallets.test.tsx.
 * Shared setup: tests/utils/transactions-page-mocks.tsx and transactions-form-actions.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, within } from '@testing-library/react';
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
import {
  changeModalInput,
  mockTransactionMutations,
  modalInput,
  openAddModal,
  selectInModal,
  selectsOnFocus,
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
} = txQueries;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const cashProduct = makeProduct({ ticker: 'LIQUIDITE.EURO', name: 'Liquidités EUR', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });

import TransactionsPage from './TransactionsPage';

beforeEach(() => {
  vi.clearAllMocks();
  mockUseAccounts.mockReturnValue({ data: [mockAccount] });
  mockUseProducts.mockReturnValue({ data: [cashProduct] });
  mockUseTransactions.mockReturnValue(queryResult([]));
});

/** Renders the page, opens the add modal and switches it to Dépôt/Retrait on account 1. */
async function renderDepositForm() {
  const { create } = mockTransactionMutations();
  const user = userEvent.setup({ delay: null });
  render(<TransactionsPage />);
  const modal = await openAddModal(user);
  await selectInModal(user, modal, 'Type', 'Dépôt/Retrait');
  await selectInModal(user, modal, 'Compte', '1');
  return { user, modal, create };
}

describe('TransactionsPage — Dépôt/Retrait form', () => {
  it('replaces the ticker dropdown with the account\'s EUR cash wallet', async () => {
    const { modal } = await renderDepositForm();

    expect(within(modal).queryByRole('combobox', { name: 'Ticker' })).not.toBeInTheDocument();
    const wallet = within(modal).getByRole('combobox', { name: 'Espèces' });
    expect(wallet).toHaveValue('EUR');
    expect(wallet).toHaveTextContent('LIQUIDITE.EURO — Liquidités EUR');
  }, 10000);

  it('changing the date field updates the date', async () => {
    const { modal } = await renderDepositForm();
    changeModalInput(modal, 'tx-depot-date', '2024-06-15');

    expect(modalInput(modal, 'tx-depot-date')).toHaveValue('2024-06-15');
  }, 10000);

  it('the amount input selects its text on focus', async () => {
    const { modal } = await renderDepositForm();
    expect(selectsOnFocus(modalInput(modal, 'tx-depot-montant'))).toBe(true);
  }, 10000);

  it('a withdrawal pre-fills the broker\'s fee on a fee line, whose amount selects its text on focus', async () => {
    mockUseAccounts.mockReturnValue({ data: [{ ...mockAccount, withdrawal_fee_eur: 2.5 }] });
    const { user, modal } = await renderDepositForm();
    await user.click(within(modal).getByRole('button', { name: 'Retrait' }));

    const feeAmount = within(modal).getByRole('spinbutton', { name: 'Montant du frais' }) as HTMLInputElement;
    expect(feeAmount).toHaveValue(2.5);
    expect(selectsOnFocus(feeAmount)).toBe(true);
  }, 10000);
});

describe('TransactionsPage — Dépôt/Retrait submission', () => {
  it.each([
    { name: 'in deposit mode (the default) sends a positive quantity', clicks: [], quantity: 1000 },
    { name: 'in withdrawal mode sends a negative quantity', clicks: ['Retrait'], quantity: -1000 },
    { name: 'switched back from withdrawal to deposit sends a positive quantity', clicks: ['Retrait', 'Dépôt'], quantity: 1000 },
  ])('$name', async ({ clicks, quantity }) => {
    const { user, modal, create } = await renderDepositForm();
    for (const name of clicks) await user.click(within(modal).getByRole('button', { name }));
    changeModalInput(modal, 'tx-depot-montant', '1000');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'Actif', ticker: 'LIQUIDITE.EURO', currency: 'EUR', account_id: 1, quantity, unit_price: 1,
    }));
  }, 10000);
});
