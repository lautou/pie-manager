// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's trade form fields: date, account, linked transaction id, ticker,
 * currency and exchange rate. Quantity and unit price live in TransactionsPage.quantityAndPrice.test.tsx.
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
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });

import TransactionsPage from './TransactionsPage';

beforeEach(() => {
  vi.clearAllMocks();
  mockUseAccounts.mockReturnValue({ data: [mockAccount] });
  mockUseProducts.mockReturnValue({ data: [mockProduct] });
  mockUseTransactions.mockReturnValue(queryResult([]));
});

/** Renders the page and opens the add modal; returns the user, the modal and the create mock. */
async function renderAddModal() {
  const { create } = mockTransactionMutations();
  const user = userEvent.setup({ delay: null });
  render(<TransactionsPage />);
  const modal = await openAddModal(user);
  return { user, modal, create };
}

describe('TransactionsPage — trade form date and account fields', () => {
  it('changing the modal date picker updates the date sent', async () => {
    const { user, modal, create } = await renderAddModal();
    changeModalInput(modal, 'tx-date', '2024-06-15');
    expect(modalInput(modal, 'tx-date').value).toBe('2024-06-15');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ date: '2024-06-15' }));
  }, 10000);

  it('changing the modal account select updates the account sent', async () => {
    const { user, modal, create } = await renderAddModal();
    await selectInModal(user, modal, 'Compte', '1');
    expect(within(modal).getByRole('combobox', { name: 'Compte' })).toHaveValue('1');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ account_id: 1 }));
  }, 10000);
});

describe('TransactionsPage — ticker and currency selection', () => {
  it('selecting a non-EUR product takes its currency and keeps the typed exchange rate', async () => {
    const { user, modal } = await renderAddModal();
    changeModalInput(modal, 'tx-exchange', '1.2');
    await selectInModal(user, modal, 'Ticker', 'AAPL');

    expect(within(modal).getByPlaceholderText('EUR')).toHaveValue('USD');
    expect(modalInput(modal, 'tx-exchange')).toHaveValue(1.2);
    expect(modal).toHaveTextContent('Devise fixée par le produit sélectionné');
  }, 10000);

  it('a forex ticker (JPYEUR=X) sets the currency to the foreign currency, not product.currency', async () => {
    // JPYEUR=X product has currency='EUR' in DB, but the held currency is JPY.
    // The form should show JPY so the exchange rate field is editable.
    mockUseProducts.mockReturnValue({ data: [
      makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' }),
    ] });
    const { user, modal } = await renderAddModal();
    await selectInModal(user, modal, 'Ticker', 'JPYEUR=X');

    expect(within(modal).getByPlaceholderText('EUR')).toHaveValue('JPY');
    expect(modalInput(modal, 'tx-exchange')).toBeEnabled();
  }, 10000);

  it('selecting a Cash product sets the unit price to 1 and locks it', async () => {
    mockUseProducts.mockReturnValue({ data: [
      makeProduct({ ticker: 'CASH.USD', name: 'Liquidités USD', category: 'Actif', instrument_type: 'Cash', currency: 'USD' }),
    ] });
    const { user, modal } = await renderAddModal();
    await selectInModal(user, modal, 'Ticker', 'CASH.USD');

    expect(modalInput(modal, 'tx-unit-price')).toHaveValue(1);
    expect(modalInput(modal, 'tx-unit-price')).toBeDisabled();
  }, 10000);

  it('selecting a EUR-denominated ticker sets the exchange rate to 1', async () => {
    mockUseProducts.mockReturnValue({ data: [
      makeProduct({ ticker: 'BNP', name: 'BNP Paribas', category: 'Actif', instrument_type: 'Action', currency: 'EUR' }),
    ] });
    const { user, modal } = await renderAddModal();
    changeModalInput(modal, 'tx-exchange', '1.3');
    await selectInModal(user, modal, 'Ticker', 'BNP');

    expect(modalInput(modal, 'tx-exchange')).toHaveValue(1);
  }, 10000);

  it('typing EUR as the currency sets the exchange rate to 1', async () => {
    const { user, modal } = await renderAddModal();
    changeModalInput(modal, 'tx-exchange', '1.3');
    await user.type(within(modal).getByPlaceholderText('EUR'), 'EUR');

    expect(modalInput(modal, 'tx-exchange')).toHaveValue(1);
  }, 10000);
});

describe('TransactionsPage — exchange rate input', () => {
  it('is disabled and offers no ECB rate when the currency is EUR', async () => {
    const { user, modal } = await renderAddModal();
    expect(within(modal).getByRole('button', { name: 'Taux BCE du jour' })).toBeInTheDocument();
    await user.type(within(modal).getByPlaceholderText('EUR'), 'EUR');

    expect(modalInput(modal, 'tx-exchange')).toBeDisabled();
    expect(within(modal).queryByRole('button', { name: 'Taux BCE du jour' })).not.toBeInTheDocument();
  }, 10000);

  it('ignores a change while the currency is EUR', async () => {
    const { user, modal, create } = await renderAddModal();
    await user.type(within(modal).getByPlaceholderText('EUR'), 'EUR');
    changeModalInput(modal, 'tx-exchange', '1.5');
    expect(modalInput(modal, 'tx-exchange')).toHaveValue(1);
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ exchange_rate: 1 }));
  }, 10000);

  it('sends the typed rate for a non-EUR ticker', async () => {
    const { user, modal, create } = await renderAddModal();
    await selectInModal(user, modal, 'Ticker', 'AAPL');
    changeModalInput(modal, 'tx-exchange', '1.15');
    await submitModal(user, modal);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ ticker: 'AAPL', currency: 'USD', exchange_rate: 1.15 }));
  }, 10000);

  it('selects its content on focus', async () => {
    const { modal } = await renderAddModal();
    expect(selectsOnFocus(modalInput(modal, 'tx-exchange'))).toBe(true);
  }, 10000);
});
