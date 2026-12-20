// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for FiscalitePage — Moins-values reportables.
 *
 * Business rules (current year = 2026):
 *  - EXPIRED:  tax_year <= 2015   (grayed, not in totals, shows message)
 *  - EXPIRING: tax_year == 2016   (yellow, warning badge)
 *  - ACTIVE:   tax_year >= 2016   (normal, counted in totals)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';

// ── Routing mock ──────────────────────────────────────────────────────────────
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

// ── PatternFly mocks ──────────────────────────────────────────────────────────
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Alert: ({ title, variant }: any) => (
    <div data-testid={`alert-${variant}`} role="alert">{title}</div>
  ),
  Button: ({ children, icon, onClick, isDisabled, 'aria-label': ariaLabel }: any) => (
    <button onClick={onClick} disabled={isDisabled} aria-label={ariaLabel}>{icon}{children}</button>
  ),
  FormSelect: ({ children, value, onChange, 'aria-label': ariaLabel }: any) => (
    <select aria-label={ariaLabel} value={value} onChange={(e: any) => onChange?.(e, e.target.value)}>
      {children}
    </select>
  ),
  FormSelectOption: ({ value, label }: any) => (
    <option value={value}>{label}</option>
  ),
  PageSection: ({ children }: any) => <div>{children}</div>,
  Spinner: ({ 'aria-label': ariaLabel }: any) => <div data-testid="spinner" aria-label={ariaLabel} />,
  Title: ({ children }: any) => <h1>{children}</h1>,
}));

vi.mock('@patternfly/react-table', () => ({
  ...pfTableStubs,
  // Override Tr to forward data-testid for new-row assertions
  Tr: ({ children, style, 'data-testid': testId }: any) => (
    <tr style={style} data-testid={testId}>{children}</tr>
  ),
}));

vi.mock('@patternfly/react-icons', () => ({
  ...pfIconStubs,
  TrashIcon: () => <span data-testid="trash-icon">trash</span>,
}));

// ── API mocks ─────────────────────────────────────────────────────────────────
const mockUseFiscalCarryForwards = vi.fn();
const mockUseCreateCarryForward = vi.fn();
const mockUseUpdateCarryForward = vi.fn();
const mockUseDeleteCarryForward = vi.fn();
const mockUseFiscalCurrentYearPv = vi.fn();
const mockUseBrokers = vi.fn();

vi.mock('../api/queries', () => ({
  useFiscalCarryForwards: (...args: any[]) => mockUseFiscalCarryForwards(...args),
  useCreateCarryForward: () => mockUseCreateCarryForward(),
  useUpdateCarryForward: () => mockUseUpdateCarryForward(),
  useDeleteCarryForward: () => mockUseDeleteCarryForward(),
  useFiscalCurrentYearPv: (...args: any[]) => mockUseFiscalCurrentYearPv(...args),
  useBrokers: (...args: any[]) => mockUseBrokers(...args),
}));

// ── Test data ─────────────────────────────────────────────────────────────────
const activeEntry = {
  id: 1,
  portfolio_id: 1,
  tax_year: 2022,
  amount_eur: -5000,
};

const expiringEntry = {
  id: 2,
  portfolio_id: 1,
  tax_year: 2016,
  amount_eur: -3000,
};

const expiredEntry = {
  id: 3,
  portfolio_id: 1,
  tax_year: 2013,
  amount_eur: -8000,
};

import TaxPage from './TaxPage';
import { ui } from '../theme/uiColors';
import { formatEUR } from '../utils/format';

/** The carry-forward table row of a tax year. */
function yearRow(year: number): HTMLElement {
  return screen.getByText(String(year), { selector: 'td' }).closest('tr') as HTMLElement;
}

const cellTexts = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent);
/** Ticker, product, account and quantity of each line of the sell-then-rebuy plan table. */
const planLines = () => within(screen.getByRole('table', { name: 'Recommandation : vendre puis racheter' }))
  .getAllByRole('row').slice(1).map((row) => cellTexts(row).slice(0, 4));

/** Opens the inline amount editor of the only displayed carry-forward. */
function startEditing(): HTMLInputElement {
  fireEvent.click(screen.getByTestId('amount-display'));
  return screen.getByRole('spinbutton') as HTMLInputElement;
}

// CURRENT_YEAR in TaxPage.tsx is computed from `new Date()` — pin the system date so the
// EXPIRED/EXPIRING/ACTIVE fixtures below (anchored on a 2026 "current year") stay deterministic
// regardless of the real date the suite runs on. Only `Date` is mocked (no vi.useFakeTimers()),
// so fireEvent/waitFor below keep using real timers.
beforeEach(() => {
  vi.setSystemTime(new Date(2026, 5, 15));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('TaxPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult(undefined));
    mockUseBrokers.mockReturnValue({ data: [] });
    mockUseCreateCarryForward.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });
    mockUseUpdateCarryForward.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });
    mockUseDeleteCarryForward.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    });
  });

  // ── Test 1: page title and empty state ────────────────────────────────────
  it('renders the "Fiscalité" title and an empty-state message when nothing is recorded', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    render(<TaxPage />);
    expect(screen.getByRole('heading', { name: 'Fiscalité' })).toBeInTheDocument();
    expect(screen.getByText(/Aucune moins-value reportable enregistrée/i)).toBeInTheDocument();
    expect(screen.getByTestId('total-declared').textContent).toBe(formatEUR(0));
  });

  // ── Test 2: shows active carry-forwards ────────────────────────────────────
  it('shows an active carry-forward with its amount, still to offset, and editable', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    render(<TaxPage />);
    const row = yearRow(2022);
    expect(cellTexts(row).slice(0, 3)).toEqual(['2022', formatEUR(-5000), formatEUR(-5000)]);
    expect(row.getAttribute('style')).toBeNull();
    expect(within(row).getByRole('button', { name: 'Modifier' })).toBeInTheDocument();
  });

  // ── Test 3: expired row has gray style and expiry message ──────────────────
  it('shows expired row with gray style and "Délai d\'imputation dépassé" message', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([expiredEntry]));
    render(<TaxPage />);
    const row = yearRow(2013);
    expect(row.style.color).toBe(ui.text.subtle);
    expect(row.style.backgroundColor).toBe(ui.background.secondary);
    expect(within(row).getByText(/Délai d.imputation dépassé — cette MV ne peut plus être imputée/i))
      .toBeInTheDocument();
    // An expired amount can no longer be edited
    expect(within(row).queryByRole('button', { name: 'Modifier' })).toBeNull();
    fireEvent.click(screen.getByTestId('amount-display'));
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  // ── Test 4: 2016 shows expiry warning badge ────────────────────────────────
  it('shows 2016 expiry warning badge "⚠ Expire en 2026 !"', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([expiringEntry]));
    render(<TaxPage />);
    const row = yearRow(2016);
    expect(within(row).getByTestId('expiry-warning')).toHaveTextContent('Expire en 2026 !');
    expect(row.style.backgroundColor).toBe(ui.background.warning);
    // Still counted: offset amount shown, not the expired note
    expect(cellTexts(row)[2]).toBe(formatEUR(-3000));
  });

  // ── Test 5: totals exclude expired rows ────────────────────────────────────
  it('totals exclude expired rows', () => {
    // activeEntry: -5000, expiringEntry: -3000 (active), expiredEntry: -8000 (expired)
    // Total should be -5000 + -3000 = -8000, NOT including -8000 from expiredEntry
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry, expiringEntry, expiredEntry]));
    render(<TaxPage />);

    // -5000 (2022) + -3000 (2016); the expired -8000 (2013) is left out
    expect(screen.getByTestId('total-declared').textContent).toBe(formatEUR(-8000));
  });

  // ── Test 6: "Ajouter une année" button adds a new row ─────────────────────
  it('"Ajouter une année" button shows a new editable row', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    render(<TaxPage />);

    const addBtn = screen.getByText('Ajouter une année');
    fireEvent.click(addBtn);

    const newRow = screen.getByTestId('new-row');
    // Newest year first: the current year is offered by default
    expect((within(newRow).getByLabelText("Sélectionner l'année fiscale") as HTMLSelectElement).value).toBe('2026');
    expect(within(newRow).getByLabelText('Montant moins-value')).toHaveValue(0);
    expect(screen.queryByText('Ajouter une année')).toBeNull();
    expect(screen.queryByText(/Aucune moins-value reportable enregistrée/i)).toBeNull();
  });

  // ── Test 7: spinner shown while loading ───────────────────────────────────
  it('shows spinner while loading', () => {
    mockUseFiscalCarryForwards.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
    });
    render(<TaxPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  // ── Test 8: error alert when isError ──────────────────────────────────────
  it('shows error alert when data fails to load', () => {
    mockUseFiscalCarryForwards.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    render(<TaxPage />);
    expect(screen.getByTestId('alert-danger')).toHaveTextContent(/Erreur/);
    expect(screen.queryByRole('table')).toBeNull();
  });

  // ── Test 9: new row Annuler hides the row ─────────────────────────────────
  it('clicking Annuler hides the new row', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    render(<TaxPage />);

    fireEvent.click(screen.getByText('Ajouter une année'));
    expect(screen.getByTestId('new-row')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Annuler'));
    expect(screen.queryByTestId('new-row')).toBeNull();
  });

  // ── Test 10: delete asks for confirmation first ──────────────────────────
  describe('deleting a carry-forward', () => {
    function renderWithDelete(mutateAsync: ReturnType<typeof vi.fn>) {
      mockUseDeleteCarryForward.mockReturnValue({ mutateAsync, isPending: false });
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
      render(<TaxPage />);
      // The Button mock renders a <button> with the trash icon as child text
      fireEvent.click(screen.getByText('trash'));
    }

    it('deletes only once confirmed', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined);
      renderWithDelete(mutateAsync);
      expect(mutateAsync).not.toHaveBeenCalled();
      expect(screen.getByText(`Supprimer le report de moins-value de ${activeEntry.tax_year} ?`)).toBeInTheDocument();
      fireEvent.click(screen.getByText('Supprimer'));
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: activeEntry.id, portfolio_id: 1 }));
      await waitFor(() => expect(screen.queryByTestId('modal')).not.toBeInTheDocument());
    });

    it('deletes nothing when cancelled', () => {
      const mutateAsync = vi.fn();
      renderWithDelete(mutateAsync);
      fireEvent.click(screen.getByText('Annuler'));
      expect(mutateAsync).not.toHaveBeenCalled();
      expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
    });

    it("keeps the dialog open with the backend's error when the delete fails", async () => {
      renderWithDelete(vi.fn().mockRejectedValue({ response: { data: { detail: 'Entry is locked' } } }));
      fireEvent.click(screen.getByText('Supprimer'));
      expect(await screen.findByText('Entry is locked')).toBeInTheDocument();
      // Cancelling clears the error for the next attempt
      fireEvent.click(screen.getByText('Annuler'));
      fireEvent.click(screen.getByText('trash'));
      expect(screen.queryByText('Entry is locked')).not.toBeInTheDocument();
    });
  });

  // ── Test 12: new row Enregistrer calls createMutation.mutateAsync ─────────
  it('clicking Enregistrer in new row calls createMutation.mutateAsync', async () => {
    const mockMutateAsync = vi.fn().mockResolvedValue({});
    mockUseCreateCarryForward.mockReturnValue({
      mutateAsync: mockMutateAsync,
      isPending: false,
    });
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    render(<TaxPage />);

    fireEvent.click(screen.getByText('Ajouter une année'));

    // Set a positive amount
    const amountInput = screen.getByLabelText('Montant moins-value');
    fireEvent.change(amountInput, { target: { value: '1000' } });

    fireEvent.click(screen.getByText('Enregistrer'));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledWith({
      portfolio_id: 1,
      tax_year: 2026,
      amount_eur: -1000,
    }));
    // The new row closes once saved
    await waitFor(() => expect(screen.queryByTestId('new-row')).toBeNull());
  });

  // ── Test 13: total-remaining equals total-declared ────────────────────────
  it('total restant equals total declared (same value for now)', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    render(<TaxPage />);
    const declared = screen.getByTestId('total-declared').textContent;
    const remaining = screen.getByTestId('total-remaining').textContent;
    expect(declared).toBe(remaining);
  });

  // ── Test 14: amount input auto-selects on focus ───────────────────────────
  it('amount input calls select() on focus', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    render(<TaxPage />);
    fireEvent.click(screen.getByText('Ajouter une année'));

    const amountInput = screen.getByLabelText('Montant moins-value') as HTMLInputElement;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const selectSpy = vi.spyOn(amountInput as any, 'select');
    fireEvent.focus(amountInput);
    expect(selectSpy).toHaveBeenCalled();
  });

  // ── Test 14b: NewRow handleSave — amountAbs <= 0 shows error (lines 247-248) ──
  it('shows "Le montant doit être positif" and skips the create mutation when the amount is zero', async () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    const mockMutateAsync = vi.fn();
    mockUseCreateCarryForward.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });

    render(<TaxPage />);
    fireEvent.click(screen.getByText('Ajouter une année'));

    // Do NOT set amount → amountAbs stays 0
    fireEvent.click(screen.getByText('Enregistrer'));
    expect(screen.getByText('Le montant doit être positif.')).toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  // ── Test 14c: Inline amount edit ──────────────────────────────────────────
  it('inline amount edit input opens on the positive amount and selects its text on focus', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    render(<TaxPage />);

    const editInput = startEditing();
    expect(editInput).toHaveValue(5000);
    const selectSpy = vi.spyOn(editInput, 'select');
    fireEvent.focus(editInput);
    expect(selectSpy).toHaveBeenCalled();

    fireEvent.change(editInput, { target: { value: '6000' } });
    expect(editInput).toHaveValue(6000);
  });

  it.each([
    ['leaving the field', (input: HTMLInputElement) => fireEvent.blur(input), '6000', -6000],
    ['pressing Enter', (input: HTMLInputElement) => fireEvent.keyDown(input, { key: 'Enter' }), '7000', -7000],
    ['typing a negative value then leaving the field', (input: HTMLInputElement) => fireEvent.blur(input), '-4000', -4000],
  ])('saves the edited amount as a loss on %s', (_label, commit, typed, saved) => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    const mockMutate = vi.fn();
    mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: mockMutate, isPending: false });
    render(<TaxPage />);

    const editInput = startEditing();
    fireEvent.change(editInput, { target: { value: typed } });
    commit(editInput);
    expect(mockMutate).toHaveBeenCalledWith({ id: 1, portfolio_id: 1, amount_eur: saved });
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it.each([
    ['the API error message', { response: { data: { detail: { code: 'x.y', message: 'Boom' } } } }, 'Boom'],
    ['"Erreur" when the error has no detail', new Error('Network error'), 'Erreur'],
  ])('a failed amount update shows %s in the row, cleared when editing again', async (_label, error, message) => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(error), isPending: false });
    render(<TaxPage />);

    const editInput = startEditing();
    fireEvent.change(editInput, { target: { value: '6000' } });
    fireEvent.blur(editInput);
    expect(await within(yearRow(2022)).findByText(message)).toBeInTheDocument();
    startEditing();
    expect(within(yearRow(2022)).queryByText(message)).toBeNull();
  });

  it('does not call the update mutation on blur when the amount is unchanged', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    const mockMutate = vi.fn();
    mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: mockMutate, isPending: false });
    render(<TaxPage />);

    fireEvent.blur(startEditing());
    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('amount-display').textContent).toBe(formatEUR(-5000));
  });

  it('pressing Escape while editing the amount cancels the edit', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    const mockMutate = vi.fn();
    mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: mockMutate, isPending: false });
    render(<TaxPage />);

    const editInput = startEditing();
    fireEvent.change(editInput, { target: { value: '9000' } });
    fireEvent.keyDown(editInput, { key: 'Escape' });
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.getByTestId('amount-display').textContent).toBe(formatEUR(-5000));
    expect(mockMutate).not.toHaveBeenCalled();
    // Reopening starts again from the recorded amount, not the abandoned value
    expect(startEditing()).toHaveValue(5000);
  });

  it('the edit button opens the inline amount editor too', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
    render(<TaxPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    expect(screen.getByRole('spinbutton')).toHaveValue(5000);
  });

  // ── Test 15: NewRow handleSave error — non-Error throw (lines 259-260) ────────
  it('NewRow handleSave: non-Error throw shows fallback message', async () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    const mockMutateAsync = vi.fn().mockRejectedValue('plain string error');
    mockUseCreateCarryForward.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });

    render(<TaxPage />);
    fireEvent.click(screen.getByText('Ajouter une année'));

    const amountInput = screen.getByLabelText('Montant moins-value');
    fireEvent.change(amountInput, { target: { value: '500' } });

    fireEvent.click(screen.getByText('Enregistrer'));
    await waitFor(() => expect(screen.getByText('Erreur lors de la création.')).toBeInTheDocument());
  });

  // ── Test 16: NewRow year select ───────────────────────────────────────────
  it('offers only the unused years from the current one down, and saves the chosen year', async () => {
    const mockMutateAsync = vi.fn().mockResolvedValue({});
    mockUseCreateCarryForward.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));

    render(<TaxPage />);
    fireEvent.click(screen.getByText('Ajouter une année'));

    const yearSelect = screen.getByLabelText("Sélectionner l'année fiscale") as HTMLSelectElement;
    const years = Array.from(yearSelect.options).map((o) => o.value);
    // 2026 down to 2010, without the recorded 2022
    expect(years[0]).toBe('2026');
    expect(years[years.length - 1]).toBe('2010');
    expect(years).not.toContain('2022');
    expect(years).toHaveLength(16);

    fireEvent.change(yearSelect, { target: { value: '2019' } });
    fireEvent.change(screen.getByLabelText('Montant moins-value'), { target: { value: '250' } });
    fireEvent.click(screen.getByText('Enregistrer'));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledWith({
      portfolio_id: 1, tax_year: 2019, amount_eur: -250,
    }));
  });

  // ── Fiscal simulation section (lines 450-487) — requires pvNetCurrentYear !== null ──────

  describe('TaxPage — fiscal simulation section', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
      mockUseDeleteCarryForward.mockReturnValue({ mutate: vi.fn(), isPending: false });
      mockUseCreateCarryForward.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    });

    /** The amount shown on a simulation line, and its colour. */
    function simLine(label: string) {
      const line = screen.getByText(label).closest('.tax-line') as HTMLElement;
      const amount = line.querySelectorAll('strong');
      const value = amount[amount.length - 1] as HTMLElement;
      return { text: value.textContent, color: value.style.color };
    }

    const lossStockAlert = (amount: number) =>
      `✓ Il vous reste ${formatEUR(amount)} de moins-values reportables disponibles pour 2026.`;
    const taxableAlert = (amount: number) =>
      `⚠️ PV imposables estimées : ${formatEUR(amount)} — votre stock de MV est épuisé pour 2026.`;

    it.each([
      // loss backlog -5000, net gains +2000 → 3000 of losses left
      ['a remaining loss stock', -5000, 2000, `+${formatEUR(2000)}`, ui.text.success, formatEUR(-3000), ui.text.danger, lossStockAlert(3000)],
      // backlog -1000, net gains +2000 → 1000 taxable
      ['taxable gains', -1000, 2000, `+${formatEUR(2000)}`, ui.text.success, `+${formatEUR(1000)}`, ui.text.success, taxableAlert(1000)],
      // backlog fully used: 0 counts as taxable
      ['a stock used up exactly', -2000, 2000, `+${formatEUR(2000)}`, ui.text.success, `+${formatEUR(0)}`, ui.text.success, taxableAlert(0)],
      // a net loss this year adds to the backlog
      ['a net loss this year', -8000, -1500, formatEUR(-1500), ui.text.danger, formatEUR(-9500), ui.text.danger, lossStockAlert(9500)],
    ])('simulates the current year with %s', (_label, backlog, netPv, netText, netColor, stockText, stockColor, alertText) => {
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([{ id: 1, portfolio_id: 1, tax_year: 2022, amount_eur: backlog }]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({ year: 2026, net_realized_pv: netPv, details: [] }));

      render(<TaxPage />);
      expect(screen.getByText('Simulation fiscale 2026')).toBeInTheDocument();
      expect(simLine('Total MV reportable').text).toBe(formatEUR(backlog));
      expect(simLine('PV nettes réalisées 2026 (CTO)')).toEqual({ text: netText, color: netColor });
      expect(simLine('Total PV/MV à déclarer')).toEqual({ text: stockText, color: stockColor });
      expect(document.querySelector('.tax-alert')?.textContent).toBe(alertText);
    });

    it('hides the fiscal simulation section when current-year PV data is unavailable', () => {
      const activeEntry = { id: 1, portfolio_id: 1, tax_year: 2022, amount_eur: -5000 };
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult(undefined));

      render(<TaxPage />);
      expect(screen.queryByText(/Simulation fiscale 2026/i)).toBeNull();
    });

    it('shows the gains/losses breakdown and toggles the per-disposal detail table when disposals exist', () => {
      const activeEntry2022 = { id: 1, portfolio_id: 1, tax_year: 2022, amount_eur: -5000 };
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([activeEntry2022]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
        year: 2026,
        net_realized_pv: 300,
        details: [
          { date: '2026-03-10', ticker: 'AAA', product_name: 'Product A', qty_sold: 10, realized_pv: 500, account_id: 1, sell_price: 50, sell_currency: 'EUR', sell_price_eur: 50 },
          { date: '2026-02-05', ticker: 'BBB', product_name: 'Product B', qty_sold: 5, realized_pv: -200, account_id: 1, sell_price: 50, sell_currency: 'EUR', sell_price_eur: 50 },
          { date: '2026-01-01', ticker: 'CCC', product_name: 'Product C', qty_sold: 2, realized_pv: 0, account_id: 1, sell_price: 50, sell_currency: 'EUR', sell_price_eur: 50 },
        ],
      }));

      render(<TaxPage />);

      // Gross gains/losses subtotal, always visible once there are disposals
      expect(document.querySelector('.tax-line--gross')?.textContent)
        .toBe(`Plus-values: +${formatEUR(500)}Moins-values: ${formatEUR(-200)}`);

      // Detail table hidden by default
      expect(screen.queryByText('AAA')).toBeNull();

      fireEvent.click(screen.getByText('Voir le détail'));
      expect(screen.getByText('AAA')).toBeInTheDocument();
      expect(screen.getByText('BBB')).toBeInTheDocument();
      expect(screen.getByText('CCC')).toBeInTheDocument();
      expect(screen.getByText('Product A')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Masquer le détail'));
      expect(screen.queryByText('AAA')).toBeNull();
    });

    it('hides the gains/losses breakdown and detail toggle when there are no disposals for the year', () => {
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({ year: 2026, net_realized_pv: 0, details: [] }));

      render(<TaxPage />);
      expect(screen.queryByText('Voir le détail')).toBeNull();
      expect(screen.queryByText(/Plus-values/)).toBeNull();
    });

    it('shows only the realized-losses section when every disposal this year is a loss', () => {
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
        year: 2026,
        net_realized_pv: -300,
        details: [
          { date: '2026-02-05', ticker: 'ONLYLOSS', product_name: 'Only Loss', qty_sold: 5, realized_pv: -300, account_id: 1 },
        ],
      }));

      render(<TaxPage />);
      fireEvent.click(screen.getByText('Voir le détail'));
      expect(screen.getByText('ONLYLOSS')).toBeInTheDocument();
      expect(screen.queryByText('Plus-values réalisées')).toBeNull();
      expect(screen.getByText('Moins-values réalisées')).toBeInTheDocument();
    });

    it('shows only the realized-gains section when every disposal this year is a gain', () => {
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
        year: 2026,
        net_realized_pv: 300,
        details: [
          { date: '2026-02-05', ticker: 'ONLYGAIN', product_name: 'Only Gain', qty_sold: 5, realized_pv: 300, account_id: 1 },
        ],
      }));

      render(<TaxPage />);
      fireEvent.click(screen.getByText('Voir le détail'));
      expect(screen.getByText('ONLYGAIN')).toBeInTheDocument();
      expect(screen.getByText('Plus-values réalisées')).toBeInTheDocument();
      expect(screen.queryByText('Moins-values réalisées')).toBeNull();
    });

    it('shows a message when there is no unrealized-loss candidate', () => {
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({ year: 2026, net_realized_pv: 0, details: [], loss_harvesting_candidates: [] }));

      render(<TaxPage />);
      expect(screen.getByText('Aucune position en moins-value latente actuellement.')).toBeInTheDocument();
    });

    it('renders the loss-harvesting candidates table when candidates exist', () => {
      mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
      mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
        year: 2026,
        net_realized_pv: 0,
        details: [],
        loss_harvesting_candidates: [
          {
            account_id: 1, ticker: 'LOSS.DE', product_name: 'Losing ETF',
            qty_held: 10, cump: 100, current_value_eur: 800, unrealized_pv: -200,
          },
        ],
      }));

      render(<TaxPage />);
      expect(screen.getByText('LOSS.DE')).toBeInTheDocument();
      expect(screen.getByText('Losing ETF')).toBeInTheDocument();
      expect(screen.getByText(/-200,00/)).toBeInTheDocument();
    });
  });
});

describe('TaxPage — loss-harvesting sell-then-rebuy plan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    mockUseBrokers.mockReturnValue({ data: [] });
  });

  it('does not render the plan when there is no taxable surplus (target <= 0)', () => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: -50,
      details: [],
      loss_harvesting_candidates: [
        { account_id: 1, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 100, cump: 20, current_value_eur: 1000, unrealized_pv: -1000 },
      ],
    }));

    render(<TaxPage />);
    expect(screen.queryByText('Recommandation : vendre puis racheter')).toBeNull();
  });

  it('recommends selling the full candidate when its loss exactly covers the target', () => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 1000,
      details: [],
      loss_harvesting_candidates: [
        { account_id: 1, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 100, cump: 20, current_value_eur: 1000, unrealized_pv: -1000 },
      ],
    }));

    render(<TaxPage />);
    expect(screen.getByText('Recommandation : vendre puis racheter')).toBeInTheDocument();
    expect(screen.getByText('1 000,00 € de moins-value générée sur 1 000,00 € de cible')).toBeInTheDocument();
    expect(screen.queryByText(/couvrir entièrement la cible/)).toBeNull();
  });

  it('folds the real broker commission into the estimated loss and shows the account name', () => {
    mockUseBrokers.mockReturnValue({
      data: [{ id: 5, name: 'Degiro', commission_schedule: [{ type: 'flat', up_to: null, value: 3 }] }],
    });
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 103,
      details: [],
      loss_harvesting_candidates: [
        { account_id: 5, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 100, cump: 20, current_value_eur: 900, unrealized_pv: -100 },
      ],
    }));

    render(<TaxPage />);
    // 100€ latent loss + the real 3€ Degiro flat fee = 103€, matching the target exactly.
    expect(screen.getByText('103,00 € de moins-value générée sur 103,00 € de cible')).toBeInTheDocument();
    expect(planLines()).toEqual([['LOSS.DE', 'Losing ETF', 'Degiro', '100']]);
  });

  it('attributes each account its own broker fee for the same ticker held on two accounts', () => {
    mockUseBrokers.mockReturnValue({
      data: [
        { id: 5, name: 'Degiro', commission_schedule: [{ type: 'flat', up_to: null, value: 3 }] },
        { id: 2, name: 'IBKR', commission_schedule: [{ type: 'flat', up_to: null, value: 1.25 }] },
      ],
    });
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 103,
      details: [],
      loss_harvesting_candidates: [
        { account_id: 5, ticker: 'SHARED.DE', product_name: 'Shared ETF', qty_held: 100, cump: 20, current_value_eur: 900, unrealized_pv: -100 },
        { account_id: 2, ticker: 'SHARED.DE', product_name: 'Shared ETF', qty_held: 50, cump: 20, current_value_eur: 450, unrealized_pv: -50 },
      ],
    }));

    render(<TaxPage />);
    // The worse (Degiro) candidate alone, plus its own 3€ fee, exactly covers the 103€ target —
    // the IBKR line must never be touched, and never contribute its own 1.25€ fee.
    expect(screen.getByText('103,00 € de moins-value générée sur 103,00 € de cible')).toBeInTheDocument();
    expect(planLines()).toEqual([['SHARED.DE', 'Shared ETF', 'Degiro', '100']]);
  });

  it('rounds the cutoff quantity up by default (fractionnement unchecked)', () => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 100,
      details: [],
      loss_harvesting_candidates: [
        // per-unit loss = 300/100 = 3 -> exact qty for 100 target = 33.333...
        { account_id: 1, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 100, cump: 20, current_value_eur: 700, unrealized_pv: -300 },
      ],
    }));

    render(<TaxPage />);
    const checkbox = screen.getByLabelText('Fractionnement possible des actifs') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(screen.getByText('34')).toBeInTheDocument(); // Math.ceil(33.333...)
  });

  it('uses the exact fractional quantity once fractionnement is checked', () => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 100,
      details: [],
      loss_harvesting_candidates: [
        { account_id: 1, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 100, cump: 20, current_value_eur: 700, unrealized_pv: -300 },
      ],
    }));

    render(<TaxPage />);
    const checkbox = screen.getByLabelText('Fractionnement possible des actifs');
    fireEvent.click(checkbox);
    expect(screen.getByText('33,3333')).toBeInTheDocument();
  });

  it('shows a shortfall note when every candidate combined cannot cover the target', () => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 1000,
      details: [],
      loss_harvesting_candidates: [
        { account_id: 1, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 100, cump: 20, current_value_eur: 1000, unrealized_pv: -400 },
      ],
    }));

    render(<TaxPage />);
    expect(screen.getByText(/manque 600,00 €/)).toBeInTheDocument();
  });
});

// ── Additional branch coverage ────────────────────────────────────────────────

describe('TaxPage — row badges, inline editing edge cases, and save error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult(undefined));
    mockUseCreateCarryForward.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseDeleteCarryForward.mockReturnValue({ mutate: vi.fn(), isPending: false });
  });

  it('renders the "Année en cours" badge for an entry matching the current tax year', () => {
    // tax_year === CURRENT_YEAR (2026) → isCurrent(2026) = true → {current && ...} renders
    const currentEntry = { id: 10, portfolio_id: 1, tax_year: 2026, amount_eur: -2000 };
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([currentEntry]));
    render(<TaxPage />);
    expect(within(yearRow(2026)).getByTestId('current-year-badge')).toHaveTextContent('Année en cours');
    // The current year is no longer offered for a new row
    fireEvent.click(screen.getByText('Ajouter une année'));
    const years = Array.from((screen.getByLabelText("Sélectionner l'année fiscale") as HTMLSelectElement).options).map((o) => o.value);
    expect(years[0]).toBe('2025');
  });

  it('shows "0" (not blank) in the amount input when editing a zero-amount entry', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([{ id: 11, portfolio_id: 1, tax_year: 2022, amount_eur: 0 }]));
    render(<TaxPage />);
    expect(startEditing().value).toBe('0');
  });

  it('falls back to zero when the inline edit input is cleared to a non-numeric value', () => {
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([{ id: 12, portfolio_id: 1, tax_year: 2022, amount_eur: -3000 }]));
    const mockMutate = vi.fn();
    mockUseUpdateCarryForward.mockReturnValue({ mutateAsync: mockMutate, isPending: false });

    render(<TaxPage />);
    const editInput = startEditing();
    fireEvent.change(editInput, { target: { value: '' } });
    expect(editInput.value).toBe('0');
    fireEvent.blur(editInput);
    expect(mockMutate).toHaveBeenCalledWith({ id: 12, portfolio_id: 1, amount_eur: -0 });
  });

  it("shows the backend's error detail when creating a carry-forward fails", async () => {
    const mockMutateAsync = vi.fn().mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { data: { detail: 'Duplicate entry' } },
    });
    mockUseCreateCarryForward.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));

    render(<TaxPage />);
    fireEvent.click(screen.getByText('Ajouter une année'));

    const amountInput = screen.getByLabelText('Montant moins-value');
    fireEvent.change(amountInput, { target: { value: '500' } });
    fireEvent.click(screen.getByText('Enregistrer'));

    await waitFor(() => expect(screen.getByText('Duplicate entry')).toBeInTheDocument());
    // The form stays open for a retry
    expect(screen.getByTestId('new-row')).toBeInTheDocument();
  });
});

describe('TaxPage — CTO broker disclaimer (#172)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({ year: 2026, net_realized_pv: 0, details: [], loss_harvesting_candidates: [] }));
  });

  it('lists the CTO-flagged brokers of the portfolio, not a hardcoded list', () => {
    mockUseBrokers.mockReturnValue({
      data: [
        { id: 1, name: 'Degiro', is_cto: true },
        { id: 2, name: 'Revolut', is_cto: false },
        { id: 3, name: 'NewBroker', is_cto: true },
      ],
    });
    render(<TaxPage />);
    expect(screen.getByText(/Comptes CTO uniquement \(Degiro, NewBroker\)/)).toBeInTheDocument();
  });

  it('says no broker is flagged when none is CTO', () => {
    mockUseBrokers.mockReturnValue({ data: [{ id: 2, name: 'Revolut', is_cto: false }] });
    render(<TaxPage />);
    expect(screen.getByText(/Aucun broker marqué CTO pour ce portefeuille/)).toBeInTheDocument();
  });
});

describe('TaxPage — quote behind the loss estimate (#174)', () => {
  // The file-level beforeEach pins today to 2026-06-15.
  const quoteCandidate = (overrides: Record<string, unknown>) => ({
    account_id: 5, ticker: 'LOSS.DE', product_name: 'Losing ETF', qty_held: 10, cump: 100,
    current_value_eur: 800, unrealized_pv: -200,
    price: 80, price_currency: 'EUR', price_eur: 80, price_date: '2026-06-12',
    ...overrides,
  });
  const renderWith = (candidate: Record<string, unknown>, netRealizedPv = 100) => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({ year: 2026, net_realized_pv: netRealizedPv, details: [], loss_harvesting_candidates: [candidate] }));
    render(<TaxPage />);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    mockUseBrokers.mockReturnValue({ data: [{ id: 5, name: 'Degiro', is_cto: true, commission_schedule: null }] });
  });

  it('shows the EUR quote and its date in both the positions table and the plan', () => {
    renderWith(quoteCandidate({}));
    expect(screen.getAllByText('Cours utilisé')).toHaveLength(2);
    expect(screen.getAllByText(/^80,00\s€$/)).toHaveLength(2);
    const dates = screen.getAllByText('au 12/06/2026');
    expect(dates).toHaveLength(2);
    // 3 days old (a Friday close read on Monday): not flagged as stale.
    dates.forEach((d) => expect(d).not.toHaveAttribute('title'));
    // No EUR equivalent for a quote that is already in EUR.
    expect(screen.queryByText(/≈/)).toBeNull();
  });

  it('shows a foreign quote in its own currency with its EUR equivalent', () => {
    renderWith(quoteCandidate({ ticker: 'LOSS.US', price: 80, price_currency: 'USD', price_eur: 72 }));
    expect(screen.getAllByText(/^80,00\sUSD$/)).toHaveLength(2);
    expect(screen.getAllByText(/\(≈ 72,00\s€\)/)).toHaveLength(2);
  });

  it('flags a quote older than the staleness threshold', () => {
    renderWith(quoteCandidate({ price_date: '2026-06-10' }));
    const dates = screen.getAllByText('au 10/06/2026');
    expect(dates).toHaveLength(2);
    dates.forEach((d) => expect(d).toHaveAttribute(
      'title', "Cours de plus de 4 jours : vérifiez le cours actuel avant de passer l'ordre",
    ));
  });

  it('shows the quote column in the positions table even without a plan to display', () => {
    renderWith(quoteCandidate({}), -50); // no taxable surplus: the plan section is hidden
    expect(screen.getAllByText('Cours utilisé')).toHaveLength(1);
    expect(screen.getByText('au 12/06/2026')).toBeInTheDocument();
  });
});

describe('TaxPage — sale price in the realized disposals detail (#174)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseFiscalCarryForwards.mockReturnValue(queryResult([]));
    mockUseBrokers.mockReturnValue({ data: [] });
  });

  it('shows each sale price in its own currency, with the EUR price for a foreign sale', () => {
    mockUseFiscalCurrentYearPv.mockReturnValue(queryResult({
      year: 2026,
      net_realized_pv: 300,
      details: [
        { date: '2026-06-15', ticker: 'STKU', product_name: 'STKU', qty_sold: 12.5, realized_pv: 410.25, account_id: 1,
          sell_price: 187.345, sell_currency: 'USD', sell_price_eur: 171.1452 },
        { date: '2026-04-22', ticker: 'EXB4.PA', product_name: 'Energy ETF', qty_sold: 6, realized_pv: -96.40, account_id: 1,
          sell_price: 284.15, sell_currency: 'EUR', sell_price_eur: 284.15 },
      ],
      loss_harvesting_candidates: [],
    }));
    render(<TaxPage />);
    fireEvent.click(screen.getByText('Voir le détail'));

    expect(screen.getAllByText('Prix de cession')).toHaveLength(2); // gains table + losses table
    const stkuRow = screen.getByText('STKU', { selector: 'strong' }).closest('tr')!;
    expect(within(stkuRow).getByText(/187,345\sUSD/)).toBeInTheDocument();
    expect(within(stkuRow).getByText(/\(171,1452\s€\)/)).toBeInTheDocument();
    const stnRow = screen.getByText('EXB4.PA').closest('tr')!;
    expect(within(stnRow).getByText(/^284,15\s€$/)).toBeInTheDocument();
    // An EUR sale shows no separate EUR price.
    expect(within(stnRow).queryByText(/\(/)).toBeNull();
  });
});

