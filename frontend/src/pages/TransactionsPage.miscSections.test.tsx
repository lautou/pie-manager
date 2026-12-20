// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's linked fee lines (editing and new trades) and isRevolutFX sections — 3 smaller
 * describe blocks split out of TransactionsPage.test.tsx (which grew past 2000 lines) into
 * their own file for an isolated vi.mock() context, matching the existing
 * <Page>.<concern>.test.tsx convention. Kept together rather than as 3 separate ~60-line
 * files since none is large enough on its own to justify the extra file.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct, makeTransaction, makeBroker } from '../../tests/utils/factories';
import {
  formSelect,
  frDatePickerMock,
  mockTransactionsPage,
  openEditForm,
  openNewTransactionForm,
  transactionsFormatOverrides,
  transactionsPfCoreMock,
  transactionsQueriesMock,
  transactionsRouterMock,
  txQueries,
} from '../../tests/utils/transactions-page-mocks';
import * as commissionModule from '../utils/commission';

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

const { useTransactions: mockUseTransactions, useBrokers: mockUseAccounts, useProducts: mockUseProducts } = txQueries;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });
const mockProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', instrument_type: 'Action', currency: 'USD' });
const courtageEur = makeProduct({ ticker: 'FRAIS.COURTAGE.EUR', name: 'Courtage', category: 'Frais', currency: 'EUR' });
const taxeEur = makeProduct({ ticker: 'FRAIS.TAXE.EUR', name: 'Taxe', category: 'Frais', currency: 'EUR' });
const courtageUsd = makeProduct({ ticker: 'FRAIS.COURTAGE.USD', name: 'Commission USD', category: 'Frais', currency: 'USD' });
const bourseUsd = makeProduct({ ticker: 'FRAIS.BOURSE.USD', name: 'SEC fee', category: 'Frais', currency: 'USD' });
const courtageJpy = makeProduct({ ticker: 'FRAIS.COURTAGE.JPY', name: 'Commission JPY', category: 'Frais', currency: 'JPY' });

import TransactionsPage from './TransactionsPage';

describe('TransactionsPage — editing a transaction with linked fees', () => {
  const mainTx = makeTransaction({
    id: 1, date: '2024-01-01',
    type: 'Actif', ticker: 'AAPL', currency: 'USD',
    exchange_rate: 1.1, quantity: -10, unit_price: 150,
    unit_price_eur: 136, total_amount: -1500, total_amount_eur: -1363,
  });
  const fraisTx1 = makeTransaction({
    id: 101, date: '2024-01-01',
    type: 'Frais', ticker: 'FRAIS.COURTAGE.EUR', currency: 'EUR',
    exchange_rate: 1.0, quantity: -1, unit_price: 5.0,
    unit_price_eur: 5.0, total_amount: -5.0, total_amount_eur: -5.0,
    linked_transaction_id: 1, // linked to mainTx
  });
  const fraisTx2 = makeTransaction({
    id: 102, date: '2024-01-01',
    type: 'Frais', ticker: 'FRAIS.TAXE.EUR', currency: 'EUR',
    exchange_rate: 1.0, quantity: -1, unit_price: 2.0,
    unit_price_eur: 2.0, total_amount: -2.0, total_amount_eur: -2.0,
    linked_transaction_id: 1, // also linked to mainTx
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockTransactionsPage({ transactions: [mainTx, fraisTx1, fraisTx2], brokers: [mockAccount], products: [mockProduct] });
  });

  it('editing a tx loads each linked fee with its own product and native amount, and re-saving sends them back unchanged', async () => {
    const updateMutate = txQueries.useUpdateTransaction().mutateAsync;
    mockUseProducts.mockReturnValue({ data: [mockProduct, courtageEur, taxeEur] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    await openEditForm(user, 'AAPL');

    const products = screen.getAllByRole('combobox', { name: 'Produit de frais' }) as HTMLSelectElement[];
    const amounts = screen.getAllByRole('spinbutton', { name: 'Montant du frais' }) as HTMLInputElement[];
    expect(products.map(p => p.value)).toEqual(['FRAIS.COURTAGE.EUR', 'FRAIS.TAXE.EUR']);
    expect(amounts.map(a => a.value)).toEqual(['5', '2']);

    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(updateMutate).toHaveBeenCalledWith(expect.objectContaining({
      id: 1,
      fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 5 }, { ticker: 'FRAIS.TAXE.EUR', amount: 2 }],
    }));
  }, 10000);
});

describe('TransactionsPage — isRevolutFX section (Revolut FX commission info panel)', () => {
  // isRevolutFX = true when selectedAccount.monthly_free_eur !== null AND form.ticker === 'JPYEUR=X'
  const fxAccount = makeBroker({ id: 1, name: 'Revolut', currency: 'EUR',
    monthly_free_eur: 1000, above_monthly_rate: 0.01, weekend_rate: null });
  const jpyTx = makeTransaction({
    id: 200, date: '2024-01-01',
    type: 'Actif', ticker: 'JPYEUR=X', currency: 'EUR',
    exchange_rate: 1.0, quantity: 50000, unit_price: 0.0064,
    unit_price_eur: 0.0064, total_amount: 320, total_amount_eur: 320,
  });
  const jpyProduct = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Actif', instrument_type: 'Cash', currency: 'JPY' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockTransactionsPage({ transactions: [jpyTx], brokers: [fxAccount], products: [jpyProduct] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("editing a JPYEUR=X row on a weekday shows this month's FX volume against the free allowance", async () => {
    vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(false);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openEditForm(user);
    // This month's conversions come from the same mocked list: the 320 € row
    expect(modal.getByText(/320\s€ échangés ce mois \/ 1\s000\s€ gratuits/)).toBeInTheDocument();
    expect(modal.queryByText(/Week-end NY/)).not.toBeInTheDocument();
  }, 10000);

  it('editing a JPYEUR=X row on a weekend shows the surcharge at the above-limit rate when no weekend rate is set', async () => {
    vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(true);
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);

    const modal = await openEditForm(user);
    expect(modal.getByText(/⚠️ Week-end NY — change payant \(1,0 %\)/)).toBeInTheDocument();
    expect(modal.queryByText(/échangés ce mois/)).not.toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — linked fee lines', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTransactionsPage({ brokers: [mockAccount], products: [mockProduct] });
  });

  const fill = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });

  it('a new trade starts from the broker default fee lines, estimates only the EUR courtage, and sends each fee in its own currency', async () => {
    const createMutate = txQueries.useCreateTransaction().mutateAsync;
    mockUseAccounts.mockReturnValue({ data: [{
      ...mockAccount, default_fee_tickers: ['FRAIS.COURTAGE.USD', 'FRAIS.BOURSE.USD'],
      commission_schedule: [{ up_to: null, type: 'flat', value: 2 }],
    }] });
    mockUseProducts.mockReturnValue({ data: [mockProduct, courtageEur, courtageUsd, bourseUsd, courtageJpy] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openNewTransactionForm(user);
    expect(screen.getByText('Aucun frais')).toBeInTheDocument();

    await user.selectOptions(within(screen.getByTestId('modal')).getByRole('combobox', { name: 'Compte' }), '1');
    let products = screen.getAllByRole('combobox', { name: 'Produit de frais' }) as HTMLSelectElement[];
    expect(products.map(p => p.value)).toEqual(['FRAIS.COURTAGE.USD', 'FRAIS.BOURSE.USD']);

    await user.selectOptions(within(screen.getByTestId('modal')).getByRole('combobox', { name: 'Ticker' }), 'AAPL');
    fill('tx-exchange', '0.9');
    fill('tx-quantity', '10');
    fill('tx-unit-price', '100');

    // The schedule's flat 2 € lands on a EUR courtage line; the USD lines stay as typed.
    products = screen.getAllByRole('combobox', { name: 'Produit de frais' }) as HTMLSelectElement[];
    expect(products.map(p => p.value)).toEqual(['FRAIS.COURTAGE.USD', 'FRAIS.BOURSE.USD', 'FRAIS.COURTAGE.EUR']);
    // Only EUR and USD fee products are offered on a USD trade.
    const options = Array.from(products[0].options).map(o => o.value);
    expect(options).toContain('FRAIS.BOURSE.USD');
    expect(options).not.toContain('FRAIS.COURTAGE.JPY');

    const amounts = screen.getAllByRole('spinbutton', { name: 'Montant du frais' }) as HTMLInputElement[];
    fireEvent.change(amounts[0], { target: { value: '10' } });
    expect(screen.getByText('≈ 9.00 €')).toBeInTheDocument();
    // Total = 10 × 100 × 0.9 + 10 USD × 0.9 + 2 € (the empty SEC-fee line counts for nothing)
    expect(screen.getByText('911.00 €')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({
      fees: [{ ticker: 'FRAIS.COURTAGE.USD', amount: 10 }, { ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }],
    }));
  }, 10000);

  it('fee lines can be added, given a product, and removed', async () => {
    mockUseProducts.mockReturnValue({ data: [mockProduct, courtageEur] });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openNewTransactionForm(user);

    await user.click(screen.getByRole('button', { name: '+ Ajouter un frais' }));
    const product = screen.getByRole('combobox', { name: 'Produit de frais' }) as HTMLSelectElement;
    expect(product.value).toBe('');
    await user.selectOptions(product, 'FRAIS.COURTAGE.EUR');
    expect(product.value).toBe('FRAIS.COURTAGE.EUR');

    const amount = screen.getByRole('spinbutton', { name: 'Montant du frais' }) as HTMLInputElement;
    const selectSpy = vi.spyOn(amount, 'select');
    fireEvent.focus(amount);
    expect(selectSpy).toHaveBeenCalled();

    // (the PatternFly Button stub drops aria-label, so find the remove button by its icon)
    await user.click(within(screen.getByTestId('modal')).getByText('trash').closest('button')!);
    expect(screen.queryByRole('combobox', { name: 'Produit de frais' })).not.toBeInTheDocument();
  }, 10000);

  it('a fractional execution shows its fees read-only and never sends them', async () => {
    const updateMutate = txQueries.useUpdateTransaction().mutateAsync;
    mockUseProducts.mockReturnValue({ data: [mockProduct, courtageEur] });
    const sibling = makeTransaction({
      id: 7, date: '2024-01-01', type: 'Actif', ticker: 'AAPL',
      currency: 'EUR', exchange_rate: 1, quantity: -1, unit_price: 10, unit_price_eur: 10,
      total_amount: -10, total_amount_eur: -10,
      operation: 'Achat', fractional_parent_id: 6,
    });
    const fee = makeTransaction({
      id: 8, date: '2024-01-01', type: 'Frais', ticker: 'FRAIS.COURTAGE.EUR',
      currency: 'EUR', exchange_rate: 1, quantity: -1, unit_price: 1, unit_price_eur: 1,
      total_amount: -1, total_amount_eur: -1, linked_transaction_id: 7,
    });
    mockUseTransactions.mockReturnValue(queryResult([sibling, fee]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditForm(user, 'AAPL');

    expect((screen.getByRole('spinbutton', { name: 'Montant du frais' }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '+ Ajouter un frais' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('modal')).queryByText('trash')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(updateMutate.mock.calls[0][0].fees).toBeUndefined();
  }, 10000);

  it('a legacy fee whose product is no longer eligible stays selectable on its line', async () => {
    // A JPY fee linked to a EUR trade (recorded before the currency rule existed).
    mockUseProducts.mockReturnValue({ data: [mockProduct, courtageEur, courtageJpy] });
    const eurTx = makeTransaction({
      id: 3, date: '2024-01-01', type: 'Actif', ticker: 'AAPL',
      currency: 'EUR', exchange_rate: 1, quantity: -1, unit_price: 10, unit_price_eur: 10,
      total_amount: -10, total_amount_eur: -10, operation: 'Achat',
    });
    const jpyFee = makeTransaction({
      id: 4, date: '2024-01-01', type: 'Frais', ticker: 'FRAIS.COURTAGE.JPY',
      currency: 'JPY', exchange_rate: 0.006, quantity: -1, unit_price: 100, unit_price_eur: 0.6,
      total_amount: -100, total_amount_eur: -0.6, linked_transaction_id: 3,
    });
    mockUseTransactions.mockReturnValue(queryResult([eurTx, jpyFee]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditForm(user, 'AAPL');

    const product = screen.getByRole('combobox', { name: 'Produit de frais' }) as HTMLSelectElement;
    expect(product.value).toBe('FRAIS.COURTAGE.JPY');
    expect(Array.from(product.options).map(o => o.textContent)).toContain('FRAIS.COURTAGE.JPY');
  }, 10000);

  it('shows the total cost: the trade amount plus its fees in EUR', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    fill('tx-quantity', '3');
    fill('tx-unit-price', '10');
    fill('tx-exchange', '2');
    expect(modal.getByText('Coût total :').querySelector('strong')).toHaveTextContent('60.00 €');
  }, 10000);

  it('the FX allowance note only shows for the JPYEUR=X ticker on an account with a monthly allowance', async () => {
    const fxAccount = { ...mockAccount, monthly_free_eur: 1000, above_monthly_rate: 0.01, weekend_rate: null };
    const jpyProduct = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Actif', currency: 'EUR' });
    mockUseAccounts.mockReturnValue({ data: [fxAccount] });
    mockUseProducts.mockReturnValue({ data: [mockProduct, jpyProduct] });
    vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(false);

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const modal = await openNewTransactionForm(user);
    await user.selectOptions(formSelect('Compte'), '1');
    await user.selectOptions(formSelect('Ticker'), 'AAPL');
    expect(modal.queryByText(/gratuits/)).not.toBeInTheDocument();

    await user.selectOptions(formSelect('Ticker'), 'JPYEUR=X');
    expect(modal.getByText(/0\s€ échangés ce mois \/ 1\s000\s€ gratuits/)).toBeInTheDocument();
    vi.restoreAllMocks();
  }, 10000);
});


describe('TransactionsPage — fee lines on a deposit or withdrawal', () => {
  const account = {
    ...mockAccount, portfolio_ids: [1], withdrawal_fee_eur: 1.5, withdrawal_first_free: false,
  };
  const cashProduct = makeProduct({ ticker: 'LIQUIDITE.EURO', name: 'Liquidités EUR', category: 'Actif', instrument_type: 'Cash', currency: 'EUR' });
  const courtageEur = makeProduct({ ticker: 'FRAIS.COURTAGE.EUR', name: 'Courtage', category: 'Frais', currency: 'EUR' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockTransactionsPage({ brokers: [account], products: [cashProduct, courtageEur] });
  });

  const amounts = () => (screen.queryAllByRole('spinbutton', { name: 'Montant du frais' }) as HTMLInputElement[]).map(a => a.value);

  it('a new withdrawal pre-fills the broker withdrawal fee, and switching back to a deposit zeroes it', async () => {
    const createMutate = txQueries.useCreateTransaction().mutateAsync;
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openNewTransactionForm(user);
    const modal = within(screen.getByTestId('modal'));
    await user.selectOptions(modal.getByRole('combobox', { name: 'Compte' }), '1');
    await user.selectOptions(modal.getByRole('combobox', { name: 'Type' }), 'Dépôt/Retrait');

    await user.click(modal.getByRole('button', { name: 'Retrait' }));
    expect(amounts()).toEqual(['1.5']);

    await user.click(modal.getByRole('button', { name: 'Dépôt' }));
    expect(amounts()).toEqual(['0']);

    fireEvent.change(document.getElementById('tx-depot-montant')!, { target: { value: '100' } });
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({ quantity: 100, fees: [] }));
  }, 10000);

  it('editing a withdrawal keeps its recorded fee instead of re-applying the broker default', async () => {
    const updateMutate = txQueries.useUpdateTransaction().mutateAsync;
    const withdrawal = makeTransaction({
      id: 20, date: '2024-03-01', type: 'Actif', ticker: 'LIQUIDITE.EURO',
      currency: 'EUR', exchange_rate: 1, quantity: -100, unit_price: 1, unit_price_eur: 1,
      total_amount: -100, total_amount_eur: -100,
    });
    const fee = makeTransaction({
      id: 21, date: '2024-03-01', type: 'Frais', ticker: 'FRAIS.COURTAGE.EUR',
      currency: 'EUR', exchange_rate: 1, quantity: -1, unit_price: 2, unit_price_eur: 2,
      total_amount: -2, total_amount_eur: -2, linked_transaction_id: 20,
    });
    mockUseTransactions.mockReturnValue(queryResult([withdrawal, fee]));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openEditForm(user, 'LIQUIDITE.EURO');

    expect(amounts()).toEqual(['2']);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(updateMutate).toHaveBeenCalledWith(expect.objectContaining({
      quantity: -100, fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 2 }],
    }));
  }, 10000);
});
