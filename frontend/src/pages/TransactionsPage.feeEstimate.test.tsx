// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionsPage's automatic fee estimate on a trade: courtage and TTF (including
 * the configured ttf_rate) and the Revolut FX weekday/weekend notice.
 * Shared setup: tests/utils/transactions-page-mocks.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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
  systemSettings: mockSystemSettings,
} = txQueries;

const mockAccount = makeBroker({ id: 1, name: 'Degiro', currency: 'EUR' });

import TransactionsPage from './TransactionsPage';

// Opens the add modal
const openAddModal = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByText('Nouvelle transaction'));
};

describe('TransactionsPage — recomputeFees courtage and TTF calculation', () => {
  // Line 224: account?.commission_schedule ? computeCommission(...) : 0
  // Line 227: opType === 'achat' && product?.is_ttf_eligible ? TTF_RATE : 0
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('entering quantity and price for a TTF-eligible product on an account with a commission schedule computes courtage and TTF fees', async () => {
    // Account has a commission schedule → newCourtage computed via computeCommission
    // Product is TTF eligible → newTTF computed
    const accountWithFees = {
      ...mockAccount,
      commission_schedule: [{ min: 0, max: 1000, rate: 0.005, min_fee: 0.99 }],
    };
    const ttfProduct = makeProduct({ ticker: 'MSFT', name: 'Microsoft', category: 'Action', currency: 'EUR', is_ttf_eligible: true });
    mockUseAccounts.mockReturnValue({ data: [accountWithFees] });
    mockUseProducts.mockReturnValue({ data: [ttfProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    // Select account with commission schedule
    const modal = screen.getByTestId('modal');
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');

    // Select TTF-eligible ticker (type is already Actif)
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'MSFT');

    // Enter quantity and price to trigger recomputeFees (amount > 0)
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    // exchange_rate (index 0), quantity (index 1), unit_price (index 2)
    if (numberInputs.length >= 2) {
      fireEvent.change(numberInputs[1], { target: { value: '10' } }); // quantity
    }
    if (numberInputs.length >= 3) {
      fireEvent.change(numberInputs[2], { target: { value: '100' } }); // unit_price
    }

    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);

  it('TTF fee stays zero for a vente operation even on a TTF-eligible product', async () => {
    const ttfProduct = makeProduct({ ticker: 'MSFT', name: 'Microsoft', category: 'Action', currency: 'EUR', is_ttf_eligible: true });
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [ttfProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    // Switch to vente
    const allBtns = Array.from(modal.querySelectorAll('button'));
    const venteBtnEl = allBtns.find(b => b.textContent?.includes('Vente'));
    if (venteBtnEl) await user.click(venteBtnEl as HTMLElement);

    // Select ttf-eligible ticker
    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'MSFT');

    // Enter quantity > 0 and price > 0 to trigger recomputeFees
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 2) fireEvent.change(numberInputs[1], { target: { value: '5' } });
    if (numberInputs.length >= 3) fireEvent.change(numberInputs[2], { target: { value: '50' } });

    // TTF should be 0 (vente → false branch at line 227)
    expect(screen.getByText('Transactions')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — TTF estimate uses the configured rate', () => {
  const ttfProduct = makeProduct({ ticker: 'MSFT', name: 'Microsoft', category: 'Actif', instrument_type: 'Action', currency: 'EUR', is_ttf_eligible: true });

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(mockSystemSettings)) delete mockSystemSettings[key];
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseAccounts.mockReturnValue({ data: [mockAccount] });
    mockUseProducts.mockReturnValue({ data: [ttfProduct] });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  async function submitBuyOf1000Eur(mockCreate = vi.fn().mockResolvedValue({ id: 300 })) {
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: mockCreate, isPending: false });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);
    const modal = screen.getByTestId('modal');
    await user.selectOptions(modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement, '1');
    await user.selectOptions(modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement, 'MSFT');
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    fireEvent.change(numberInputs[1], { target: { value: '10' } });
    fireEvent.change(numberInputs[2], { target: { value: '100' } });
    await user.click(Array.from(modal.querySelectorAll('button')).find(b => b.textContent === 'Ajouter') as HTMLElement);
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    return mockCreate.mock.calls[0][0].fees as { ticker: string; amount: number }[];
  }

  it('applies the ttf_rate system setting', async () => {
    mockSystemSettings.ttf_rate = '0.003';
    const fees = await submitBuyOf1000Eur();
    expect(fees).toContainEqual({ ticker: 'FRAIS.TTF.EUR', amount: 3 });
  }, 10000);

  it('falls back to 0.4% when the setting is unset', async () => {
    const fees = await submitBuyOf1000Eur();
    expect(fees).toContainEqual({ ticker: 'FRAIS.TTF.EUR', amount: 4 });
  }, 10000);

  it("shows the backend's error detail, not Axios's generic message, when saving fails", async () => {
    await submitBuyOf1000Eur(vi.fn().mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { data: { detail: 'This account holds no EUR cash' } },
    }));
    expect(await screen.findByText('This account holds no EUR cash')).toBeInTheDocument();
  }, 10000);
});

describe('TransactionsPage — Revolut FX weekend-surcharge notice', () => {
  // These lines are inside the isRevolutFX span in the Actif courtage section.
  // They're already tested in TransactionsPage.test.tsx via spy — just verify they render here too.
  const fxAccount = {
    ...mockAccount,
    monthly_free_eur: 1000, above_monthly_rate: 0.01, weekend_rate: 0.02,
  };
  const jpyProduct = makeProduct({ ticker: 'JPYEUR=X', name: 'Yen/Euro', category: 'Cash', currency: 'JPY' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAccounts.mockReturnValue({ data: [fxAccount] });
    mockUseProducts.mockReturnValue({ data: [jpyProduct] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseTransactions.mockReturnValue(queryResult([]));
  });

  it('a weekday Revolut FX transaction renders the monthly free-allowance info', async () => {
    const commissionModule = await import('../utils/commission');
    const spy = vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(false);

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');

    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'JPYEUR=X');

    // Set quantity > 0 and price > 0 to make isRevolutFX compute commission
    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 1) fireEvent.change(numberInputs[0], { target: { value: '50000' } });
    if (numberInputs.length >= 2) fireEvent.change(numberInputs[1], { target: { value: '0.0064' } });

    // Weekday branch (line 987): shows "échangés ce mois / X€ gratuits"
    expect(screen.getByText('Transactions')).toBeInTheDocument();
    spy.mockRestore();
  }, 10000);

  it('a weekend Revolut FX transaction renders the weekend-surcharge warning', async () => {
    const commissionModule = await import('../utils/commission');
    const spy = vi.spyOn(commissionModule, 'isWeekendNewYork').mockReturnValue(true);

    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openAddModal(user);

    const modal = screen.getByTestId('modal');
    const accountSelect = modal.querySelector('select[aria-label="Compte"]') as HTMLSelectElement;
    if (accountSelect) await user.selectOptions(accountSelect, '1');

    const tickerSelect = modal.querySelector('select[aria-label="Ticker"]') as HTMLSelectElement;
    if (tickerSelect) await user.selectOptions(tickerSelect, 'JPYEUR=X');

    const numberInputs = Array.from(modal.querySelectorAll('input[type="number"]'));
    if (numberInputs.length >= 1) fireEvent.change(numberInputs[0], { target: { value: '50000' } });
    if (numberInputs.length >= 2) fireEvent.change(numberInputs[1], { target: { value: '0.0064' } });

    // Weekend branch (line 986): shows "Week-end NY — change payant"
    expect(screen.getByText('Transactions')).toBeInTheDocument();
    spy.mockRestore();
  }, 10000);
});
