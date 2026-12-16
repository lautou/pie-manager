// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Deposits and withdrawals on accounts holding cash in several currencies (issue #186):
 * wallet choice, rate, account switch, and the withdrawal-fee rule across wallets.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';

// Mock react-router-dom
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// Mock PatternFly core — override Pagination (TransactionsPage uses Page 2 / Per Page 20 buttons)
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  // Modal overridden (needs role="dialog" + footer slot)
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal" role="dialog">
        <button onClick={onClose}>Close</button>
        {children}
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div>{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div>{children}</div>,
  Alert: ({ title, children }: any) => (
    <div data-testid="alert" role="alert">
      <span>{title}</span>
      {children}
    </div>
  ),
  Pagination: ({ onSetPage, onPerPageSelect }: any) => (
    <div data-testid="pagination">
      <button onClick={() => onSetPage(null, 2)}>Page 2</button>
      <button onClick={() => onPerPageSelect?.(null, 20)}>Per Page 20</button>
    </div>
  ),
  // Override NumberInput to pass inputProps.onFocus to the actual <input>
  // so anonymous functions like (e) => e.currentTarget.select() can be invoked
  NumberInput: ({ value, onMinus, onPlus, onChange, min, isDisabled, inputProps }: any) => (
    <div>
      <button onClick={onMinus} disabled={isDisabled}>-</button>
      <input
        type="number"
        value={value}
        min={min}
        onChange={onChange}
        disabled={isDisabled}
        onFocus={inputProps?.onFocus}
      />
      <button onClick={onPlus} disabled={isDisabled}>+</button>
    </div>
  ),
}));

// Mock PatternFly table
vi.mock('@patternfly/react-table', () => pfTableStubs);

// Mock PatternFly icons
vi.mock('@patternfly/react-icons', () => pfIconStubs);

// Mock FrDatePicker
vi.mock('../components/FrDatePicker', () => ({
  default: ({ value, onChange, id }: any) => (
    <input
      id={id}
      type="date"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

// Mock format utils
vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  localDateStr: (_offset?: number) => '2026-01-01',
  dateToLocalStr: (_d?: Date) => '2026-01-01',
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatEUR3: (val: number) => `${val.toFixed(3)} €`,
  formatQty: (val: number) => val.toString(),
  formatNativeCurrency: (val: number) => val.toString(),
  formatDate: (iso: string) => iso,
}));

// Mock API queries
const mockUseTransactions = vi.fn();
// System settings by key (e.g. ttf_rate); unset keys behave as on a fresh install
const mockSystemSettings: Record<string, string> = {};
const mockUseAccounts = vi.fn();
const mockUseProducts = vi.fn();
const mockUseCreateTransaction = vi.fn();
const mockUseUpdateTransaction = vi.fn();
const mockUseDeleteTransaction = vi.fn();

vi.mock('../api/queries', () => ({
  useTransactions: (...args: any[]) => mockUseTransactions(...args),
  // The edited transaction's fees come from the same mocked list, as the API would return them
  useSystemSetting: (key: string) => ({ data: mockSystemSettings[key] === undefined ? undefined : { key, value: mockSystemSettings[key] } }),
  useLinkedFees: (pid: any, id: number | undefined) => id === undefined
    ? { data: undefined, isPending: true }
    : { data: (mockUseTransactions(pid, {}).data ?? []).filter((t: any) => t.linked_transaction_id === id), isPending: false },
  useBrokers: (...args: any[]) => mockUseAccounts(...args),
  useProducts: (...args: any[]) => mockUseProducts(...args),
  useCreateTransaction: () => mockUseCreateTransaction(),
  useUpdateTransaction: () => mockUseUpdateTransaction(),
  useDeleteTransaction: () => mockUseDeleteTransaction(),
  useEtfComposition: () => ({ data: undefined, isLoading: false }),
  fetchEcbRate: () => Promise.resolve({ currency: 'USD', rate: 0.8, ecb_value: 1.25, ecb_date: '2026-02-27' }),
}));

import TransactionsPage from './TransactionsPage';

const multiAccount = {
  id: 1, portfolio_id: 1, name: 'Broker EUR+USD', currency: 'EUR', cash_currencies: ['USD'], portfolio_ids: [1],
  withdrawal_fee_eur: 3, withdrawal_first_free: true,
};
const usdAccount = {
  id: 2, portfolio_id: 1, name: 'Broker USD', currency: 'USD', cash_currencies: null, portfolio_ids: [1],
  withdrawal_fee_eur: 3, withdrawal_first_free: false,
};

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
    create = vi.fn().mockResolvedValue({});
    mockUseTransactions.mockReturnValue({ data: [], isLoading: false, isError: false });
    mockUseAccounts.mockReturnValue({ data: [multiAccount, usdAccount] });
    mockUseProducts.mockReturnValue({ data: [] });
    mockUseCreateTransaction.mockReturnValue({ mutateAsync: create, isPending: false });
    mockUseUpdateTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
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
    mockUseTransactions.mockImplementation((_pid: string, filters?: { date_from?: string }) => ({
      data: filters?.date_from ? [
        { id: 7, account_id: 1, type: 'Actif', ticker: 'LIQUIDITE.USD', quantity: -20 },
        { id: 8, account_id: 1, type: 'Actif', ticker: 'STKU', quantity: 1 },
      ] : [],
      isLoading: false, isError: false,
    }));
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
    mockUseTransactions.mockReturnValue({ data: [{
      id: 5, portfolio_id: 1, account_id: 1, date: '2026-01-02', type: 'Actif', ticker: 'LIQUIDITE.USD',
      currency: 'USD', exchange_rate: 0.9, quantity: -40, unit_price: 1, unit_price_eur: 0.9,
      total_amount: -40, total_amount_eur: -36, balance_currency: null, balance_eur: null,
      linked_transaction_id: null, fractional_parent_id: null, cash_currency: 'USD',
    }], isLoading: false, isError: false });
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
