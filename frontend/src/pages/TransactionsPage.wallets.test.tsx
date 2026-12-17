// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Deposits and withdrawals on accounts holding cash in several currencies (issue #186):
 * wallet choice, rate, account switch, and the withdrawal-fee rule across wallets.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeTransaction, makeBroker } from '../../tests/utils/factories';
import {
  frDatePickerMock,
  mockTransactionsPage,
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
vi.mock('../api/queries', () => ({
  ...transactionsQueriesMock(),
  fetchEcbRate: () => Promise.resolve({ currency: 'USD', rate: 0.8, ecb_value: 1.25, ecb_date: '2026-02-27' }),
}));

const { useTransactions: mockUseTransactions, useUpdateTransaction: mockUseUpdateTransaction } = txQueries;

import TransactionsPage from './TransactionsPage';

const multiAccount = makeBroker({
  id: 1, name: 'Broker EUR+USD', currency: 'EUR', cash_currencies: ['USD'],
  withdrawal_fee_eur: 3, withdrawal_first_free: true,
});
const usdAccount = makeBroker({
  id: 2, name: 'Broker USD', currency: 'USD', cash_currencies: null,
  withdrawal_fee_eur: 3, withdrawal_first_free: false,
});

async function openDepositForm(user: ReturnType<typeof userEvent.setup>, accountId: string) {
  await user.click(screen.getByText('Nouvelle transaction'));
  const modal = screen.getByTestId('modal');
  await user.selectOptions(within(modal).getByRole('combobox', { name: 'Type' }), 'Dépôt/Retrait');
  await user.selectOptions(within(modal).getByRole('combobox', { name: 'Compte' }), accountId);
}

async function submit(user: ReturnType<typeof userEvent.setup>) {
  const modal = screen.getByTestId('modal');
  const btn = within(modal).getAllByRole('button').find((b) => b.textContent === 'Ajouter' || b.textContent === 'Enregistrer')!;
  await user.click(btn);
}

describe('TransactionsPage — deposits and withdrawals per wallet', () => {
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    ({ create } = mockTransactionsPage({ brokers: [multiAccount, usdAccount] }));
  });

  it('deposits into the USD wallet with the typed rate', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openDepositForm(user, '1');
    const wallet = screen.getByRole('combobox', { name: 'Espèces' }) as HTMLSelectElement;
    expect(Array.from(wallet.options).map((o) => o.value)).toEqual(['EUR', 'USD']);
    expect(document.getElementById('tx-depot-exchange')).toBeNull();
    expect(screen.getByText('Montant (EUR)')).toBeInTheDocument();
    await user.selectOptions(wallet, 'USD');
    expect(screen.getByText('Montant (USD)')).toBeInTheDocument();
    fireEvent.focus(document.getElementById('tx-depot-exchange')!);
    fireEvent.change(document.getElementById('tx-depot-exchange')!, { target: { value: '0.9' } });
    fireEvent.change(document.getElementById('tx-depot-montant')!, { target: { value: '500' } });
    await submit(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      ticker: 'LIQUIDITE.USD', currency: 'USD', exchange_rate: 0.9, quantity: 500, type: 'Actif',
    }));
  }, 10000);

  it('the ECB button fills the rate of a USD deposit on request', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openDepositForm(user, '1');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Espèces' }), 'USD');
    await user.click(screen.getByRole('button', { name: 'Taux BCE du jour' }));
    await waitFor(() => expect((document.getElementById('tx-depot-exchange') as HTMLInputElement).value).toBe('0.8'));
  });

  it("switching account moves the deposit to that account's main wallet", async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openDepositForm(user, '2');
    const wallet = screen.getByRole('combobox', { name: 'Espèces' }) as HTMLSelectElement;
    expect(wallet.value).toBe('USD');
    expect(wallet.options).toHaveLength(1);
    fireEvent.change(document.getElementById('tx-depot-montant')!, { target: { value: '10' } });
    await submit(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ ticker: 'LIQUIDITE.USD', currency: 'USD' }));
  }, 10000);

  it('counts a withdrawal from another wallet this month and proposes the EUR fee', async () => {
    mockUseTransactions.mockImplementation((_pid: string, filters?: { date_from?: string }) => queryResult(filters?.date_from ? [
      { id: 7, account_id: 1, type: 'Actif', ticker: 'LIQUIDITE.USD', quantity: -20 },
      { id: 8, account_id: 1, type: 'Actif', ticker: 'STKU', quantity: 1 },
    ] : []));
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openDepositForm(user, '1');
    await user.click(screen.getByText('Retrait'));
    fireEvent.change(document.getElementById('tx-depot-montant')!, { target: { value: '100' } });
    await submit(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      quantity: -100, fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 3 }],
    }));
  }, 10000);

  it('proposes no EUR withdrawal fee on an account holding no EUR cash', async () => {
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    await openDepositForm(user, '2');
    await user.click(screen.getByText('Retrait'));
    fireEvent.change(document.getElementById('tx-depot-montant')!, { target: { value: '100' } });
    await submit(user);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ currency: 'USD', quantity: -100, fees: [] }));
  }, 10000);

  it('editing a USD withdrawal keeps its wallet and direction', async () => {
    const update = vi.fn().mockResolvedValue({});
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: update, isPending: false });
    mockUseTransactions.mockReturnValue({ data: [makeTransaction({
      id: 5, date: '2026-01-02', type: 'Actif', ticker: 'LIQUIDITE.USD',
      currency: 'USD', exchange_rate: 0.9, quantity: -40, unit_price: 1, unit_price_eur: 0.9,
      total_amount: -40, total_amount_eur: -36,
      cash_currency: 'USD',
    })], isLoading: false, isError: false });
    const user = userEvent.setup({ delay: null });
    render(<TransactionsPage />);
    const editBtn = screen.getAllByRole('button').find((b) => b.textContent?.includes('edit'))!;
    await user.click(editBtn);
    expect((screen.getByRole('combobox', { name: 'Espèces' }) as HTMLSelectElement).value).toBe('USD');
    await submit(user);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      id: 5, ticker: 'LIQUIDITE.USD', currency: 'USD', quantity: -40, exchange_rate: 0.9,
    }));
  }, 10000);
});
