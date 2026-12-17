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
  default: ({ value, onChange, id }: any) => (
    <input
      id={id}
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
