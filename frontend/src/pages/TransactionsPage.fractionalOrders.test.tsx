// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's fractional order (additional executions) section, the
 * Achat/Vente/Attribution switch and the ticker list of the trade form. The execution rows'
 * inputs are tested in TransactionsPage.fractionalExecutionInputs.test.tsx.
 * Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { makeProduct, makeBroker } from '../../tests/utils/factories';
import {
  fillField,
  formSelect,
  frDatePickerMock,
  mockTransactionsPage,
  openNewTransactionForm,
  submitForm,
  transactionsFormatOverrides,
  transactionsPfCoreMock,
  transactionsQueriesMock,
  transactionsRouterMock,
  txQueries,
} from '../../tests/utils/transactions-page-mocks';
import { execRowInputs, execRows, setExecRow, toggleFractionalOrder } from '../../tests/utils/fractional-order-helpers';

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

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });

type User = ReturnType<typeof userEvent.setup>;

import TransactionsPage from './TransactionsPage';

describe('TransactionsPage — fractional order executions', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ create } = mockTransactionsPage({ brokers: [mockAccount], products: [mockProduct] }));
  });

  /** A new AAPL (USD) buy with the fractional-order switch on. */
  async function openFractionalOrder(user: User) {
    const modal = await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'AAPL');
    await toggleFractionalOrder(user);
    return modal;
  }

  it('the fractional switch replaces the single date/rate/quantity/price fields with the execution rows', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);

    expect(modal.getByText('1ère exec.')).toBeInTheDocument();
    expect(modal.getByRole('button', { name: '+ Ajouter une exécution' })).toBeInTheDocument();
    expect(modal.getByText("1 courtage pour l'ensemble des exécutions")).toBeInTheDocument();
    for (const id of ['tx-date', 'tx-exchange', 'tx-quantity', 'tx-unit-price']) {
      expect(document.getElementById(id)).toBeNull();
    }
    expect(execRows()).toHaveLength(1);
  }, 10000);

  it("adding an execution adds a removable row starting from the first execution's price and rate", async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);
    setExecRow(0, { rate: '1.2', quantity: '2', price: '10' });

    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    expect(execRows()).toHaveLength(2);
    const [rate, quantity, price] = execRowInputs(1);
    expect([rate.value, quantity.value, price.value]).toEqual(['1.2', '0', '10']);
    expect(within(execRows()[1]).getByRole('button', { name: 'Supprimer' })).toBeInTheDocument();
  }, 10000);

  it('clicking × on an additional execution removes its row', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    expect(execRows()).toHaveLength(2);

    await user.click(within(execRows()[1]).getByRole('button', { name: 'Supprimer' }));
    expect(execRows()).toHaveLength(1);
  }, 10000);

  it('the total line sums every execution in EUR and counts their shares', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);
    setExecRow(0, { rate: '1', quantity: '2', price: '10' });
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    setExecRow(1, { quantity: '3' });

    expect(modal.getByText('Total : 50.00 € · 5 parts')).toBeInTheDocument();
  }, 10000);

  it('the total cost counts every execution of the order, not just the first', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);
    setExecRow(0, { rate: '1', quantity: '2', price: '10' });
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    setExecRow(1, { quantity: '3' });

    expect(modal.getByText('Coût total :').querySelector('strong')).toHaveTextContent('50.00 €');
  }, 10000);

  it('turning the fractional switch off drops the added executions', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));

    await toggleFractionalOrder(user);
    expect(modal.queryByText('1ère exec.')).not.toBeInTheDocument();
    await toggleFractionalOrder(user);
    expect(execRows()).toHaveLength(1);
  }, 10000);

  it('submitting a fractional buy sends the added execution, signed like the order', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openFractionalOrder(user);
    setExecRow(0, { rate: '1.1', quantity: '2', price: '10' });
    await user.click(modal.getByRole('button', { name: '+ Ajouter une exécution' }));
    setExecRow(1, { quantity: '3', price: '11' });
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      quantity: -2, unit_price: 10, exchange_rate: 1.1,
      additional_executions: [{ date: '2026-01-01', quantity: -3, unit_price: 11, exchange_rate: 1.1 }],
    }));
  }, 10000);
});

describe('TransactionsPage — operation type switches and Attribution grants', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ create } = mockTransactionsPage({ brokers: [mockAccount], products: [mockProduct] }));
  });

  async function fillTrade(user: User) {
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'AAPL');
    fillField('tx-quantity', '4');
    fillField('tx-unit-price', '10');
  }

  it('switching the type back to Actif from Frais resets the operation type to Achat', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    await user.click(modal.getByRole('button', { name: '📈 Vente' }));
    await user.selectOptions(formSelect('Type'), 'Frais');
    await user.selectOptions(formSelect('Type'), 'Actif');
    await fillTrade(user);
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ operation: 'Achat', quantity: -4 }));
  }, 10000);

  it('clicking Achat after Vente switches the trade back to a buy', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    await user.click(modal.getByRole('button', { name: '📈 Vente' }));
    await user.click(modal.getByRole('button', { name: '📉 Achat' }));
    await fillTrade(user);
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ operation: 'Achat', quantity: -4 }));
  }, 10000);

  it('clicking Attribution switches to grant mode, resets the price to 0 but keeps it editable, and hides the fee lines', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    fillField('tx-unit-price', '50');
    expect(modal.getByText('Frais liés')).toBeInTheDocument();

    await user.click(modal.getByRole('button', { name: '🎁 Attribution' }));
    const unitPriceInput = document.getElementById('tx-unit-price') as HTMLInputElement;
    expect(unitPriceInput).toHaveValue(0);
    expect(unitPriceInput.disabled).toBe(false);
    expect(modal.queryByText('Frais liés')).not.toBeInTheDocument();
  }, 10000);

  it('a priced Attribution is sent with no fees, even on an account with a commission schedule', async () => {
    // A grant never incurs brokerage (the estimate itself is tested in
    // utils/transactionFormRules.test.ts: estimateTradeFees returns null for a grant).
    const accountWithCommission = { ...mockAccount, commission_schedule: [{ up_to: null, type: 'flat' as const, value: 2.9 }] };
    txQueries.useBrokers.mockReturnValue({ data: [accountWithCommission] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    await fillTrade(user);
    // The buy estimated a courtage line; switching to a grant must not send it
    expect(modal.getByRole('spinbutton', { name: 'Montant du frais' })).toHaveValue(2.9);
    await user.click(modal.getByRole('button', { name: '🎁 Attribution' }));
    fillField('tx-unit-price', '500');
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ operation: 'Attribution', fees: [] }));
  }, 10000);

  it('submitting an Attribution grant sends operation="Attribution" with the entered unit price', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    await user.click(modal.getByRole('button', { name: '🎁 Attribution' }));
    await fillTrade(user);
    fillField('tx-unit-price', '999');
    await submitForm(user);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ operation: 'Attribution', unit_price: 999, quantity: -4 }));
  }, 10000);
});

describe('TransactionsPage — ticker list of the trade form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('Revenu type with a Cash-instrument ticker (JPYEUR=X) shows the plain quantity field, not the Dépôt/Retrait toggle', async () => {
    // Regression: the Dépôt/Retrait toggle used to render for Revenu too whenever a
    // Cash-instrument ticker was selected (e.g. interest paid in JPY).
    const cashProduct = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });
    mockTransactionsPage({ brokers: [mockAccount], products: [cashProduct] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openNewTransactionForm(user);
    // A EUR account: JPYEUR=X (stored in EUR) would be a direct cash movement on an Actif row
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Type'), 'Revenu');
    await user.selectOptions(formSelect('Ticker'), 'JPYEUR=X');

    expect(modal.queryByRole('button', { name: 'Dépôt' })).toBeNull();
    expect(modal.queryByRole('button', { name: 'Retrait' })).toBeNull();
    expect(modal.getByText(/Revenu positif/i)).toBeInTheDocument();
    expect(document.getElementById('tx-quantity')).toBeInTheDocument();
  }, 10000);

  it('an account with allowed_tickers restricts the ticker options to them', async () => {
    const accountWithAllowed = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR', allowed_tickers: ['AAPL'] });
    mockTransactionsPage({
      brokers: [accountWithAllowed],
      products: [mockProduct, makeProduct({ ticker: 'OR', name: 'Or', category: 'Actif', currency: 'EUR' })],
    });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openNewTransactionForm(user);
    const tickerOptions = () => Array.from(formSelect('Ticker').options).map((o) => o.value);
    expect(tickerOptions()).toEqual(['', 'AAPL', 'OR']);

    await user.selectOptions(formSelect('Compte'), '1');
    expect(tickerOptions()).toEqual(['', 'AAPL']);
  }, 10000);
});
