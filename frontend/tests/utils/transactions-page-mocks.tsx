// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Mock setup shared by the TransactionsPage.<concern>.test.tsx files built on it. `vi.mock` is
 * hoisted per file, so each file keeps its own `vi.mock(...)` lines and hands them these
 * factories:
 *
 *   vi.mock('react-router-dom', () => transactionsRouterMock);
 *   vi.mock('@patternfly/react-core', () => transactionsPfCoreMock);
 *   vi.mock('@patternfly/react-table', () => pfTableStubs);
 *   vi.mock('@patternfly/react-icons', () => pfIconStubs);
 *   vi.mock('../components/FrDatePicker', () => frDatePickerMock);
 *   vi.mock('../utils/format', async (importOriginal) => ({
 *     ...(await importOriginal<typeof import('../utils/format')>()),
 *     ...transactionsFormatOverrides,
 *   }));
 *   vi.mock('../api/queries', () => transactionsQueriesMock());
 *
 * Each test then sets what the hooks return through `txQueries` (every test file gets its own
 * module instance, so its state never leaks into another file).
 */
import { vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { Broker, Product, Transaction } from '../../src/types';
import { pfCoreStubs } from './patternfly-mocks';
import { queryResult } from './queries-mock';

export const transactionsRouterMock = {
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
};

/** PatternFly core, with the components TransactionsPage's tests drive overridden. */
export const transactionsPfCoreMock = {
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
  // Pagination overridden: TransactionsPage tests click Page 2 / Per Page 20 buttons
  Pagination: ({ onSetPage, onPerPageSelect }: any) => (
    <div data-testid="pagination">
      <button onClick={() => onSetPage(null, 2)}>Page 2</button>
      <button onClick={() => onPerPageSelect?.(null, 20)}>Per Page 20</button>
    </div>
  ),
  // NumberInput passes inputProps.onFocus to the actual <input>, so anonymous handlers
  // like (e) => e.currentTarget.select() can be invoked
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
};

/** FrDatePicker as a plain date input. */
export const frDatePickerMock = {
  default: ({ value, onChange, id, ariaLabel }: any) => (
    <input
      id={id}
      aria-label={ariaLabel}
      type="date"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
};

/** utils/format entries replaced with a fixed "today" and plain number formatting. */
export const transactionsFormatOverrides = {
  localDateStr: (_offset?: number) => '2026-01-01',
  dateToLocalStr: (_d?: Date) => '2026-01-01',
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
  formatEUR3: (val: number) => `${val.toFixed(3)} €`,
  formatQty: (val: number) => val.toString(),
  formatNativeCurrency: (val: number) => val.toString(),
};

/** What the mocked API hooks return, configured per test. */
export const txQueries = {
  useTransactions: vi.fn(),
  useBrokers: vi.fn(),
  useProducts: vi.fn(),
  useCreateTransaction: vi.fn(),
  useUpdateTransaction: vi.fn(),
  useDeleteTransaction: vi.fn(),
  // System settings by key (e.g. ttf_rate); unset keys behave as on a fresh install
  systemSettings: {} as Record<string, string>,
  // Makes the edited transaction's fees fail to load
  linkedFeesFailed: { value: false },
};

/** The '../api/queries' module TransactionsPage reads, backed by `txQueries`. */
export function transactionsQueriesMock() {
  return {
    useTransactions: (...args: any[]) => txQueries.useTransactions(...args),
    useSystemSetting: (key: string) => ({
      data: txQueries.systemSettings[key] === undefined ? undefined : { key, value: txQueries.systemSettings[key] },
    }),
    // The edited transaction's fees come from the same mocked list, as the API would return them
    useLinkedFees: (pid: any, id: number | undefined) => id === undefined
      ? { data: undefined, isPending: true }
      : txQueries.linkedFeesFailed.value ? { data: undefined, isPending: false, isError: true }
      : { data: (txQueries.useTransactions(pid, {}).data ?? []).filter((t: any) => t.linked_transaction_id === id), isPending: false },
    useBrokers: (...args: any[]) => txQueries.useBrokers(...args),
    useProducts: (...args: any[]) => txQueries.useProducts(...args),
    useCreateTransaction: () => txQueries.useCreateTransaction(),
    useUpdateTransaction: () => txQueries.useUpdateTransaction(),
    useDeleteTransaction: () => txQueries.useDeleteTransaction(),
    useEtfComposition: () => queryResult(undefined),
  };
}

/** The hook results most page tests start from: these rows, brokers and products, and idle
 *  mutations whose calls the test can assert on. */
export function mockTransactionsPage({ transactions = [], brokers = [], products = [] }: {
  transactions?: Transaction[]; brokers?: Broker[]; products?: Product[];
} = {}) {
  const create = vi.fn().mockResolvedValue({});
  const update = vi.fn().mockResolvedValue({});
  const remove = vi.fn().mockResolvedValue(undefined);
  txQueries.useTransactions.mockReturnValue(queryResult(transactions));
  txQueries.useBrokers.mockReturnValue({ data: brokers });
  txQueries.useProducts.mockReturnValue({ data: products });
  txQueries.useCreateTransaction.mockReturnValue({ mutateAsync: create, isPending: false });
  txQueries.useUpdateTransaction.mockReturnValue({ mutateAsync: update, isPending: false });
  txQueries.useDeleteTransaction.mockReturnValue({ mutateAsync: remove, isPending: false });
  return { create, update, remove };
}

type User = ReturnType<typeof userEvent.setup>;

/** Opens the "new transaction" form and returns queries scoped to it. */
export async function openNewTransactionForm(user: User) {
  await user.click(screen.getByRole('button', { name: 'Nouvelle transaction' }));
  return within(screen.getByTestId('modal'));
}

/** The table row showing `text` (e.g. its ticker). */
export const tableRowOf = (text: string) => screen.getByRole('cell', { name: text }).closest('tr')!;

/** Opens the edit form of the only row, or of the row showing `rowText`. */
export async function openEditForm(user: User, rowText?: string) {
  const scope = rowText ? within(tableRowOf(rowText)) : within(screen.getByRole('table'));
  await user.click(scope.getByRole('button', { name: 'edit' }));
  return within(screen.getByTestId('modal'));
}

/** Types `value` into the form field with this id. */
export const fillField = (id: string, value: string) =>
  fireEvent.change(document.getElementById(id)!, { target: { value } });

/** The form's own selects (the toolbar has an account select with the same label). */
export const formSelect = (name: 'Type' | 'Compte' | 'Ticker' | 'Espèces') =>
  within(screen.getByTestId('modal')).getByRole('combobox', { name }) as HTMLSelectElement;

/** Clicks the form's submit button (Ajouter, or Enregistrer when editing). */
export async function submitForm(user: User) {
  const modal = within(screen.getByTestId('modal'));
  await user.click(modal.queryByRole('button', { name: 'Ajouter' }) ?? modal.getByRole('button', { name: 'Enregistrer' }));
}
