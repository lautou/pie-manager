// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for ConfigGeneralePage — EquityPremiumManager (Premium action).
 * Split out of GlobalConfigPage.test.tsx (which keeps ProductManager) — see that file's own
 * header for why every split file duplicates the full mock setup: GlobalConfigPage always
 * renders every manager on one page, so each test file needs every hook mocked regardless of
 * which manager it focuses on.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor as rtlWaitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { MOCK_BOND_COUNTRIES, MOCK_COUNTRIES, MOCK_EQUITY_PREMIUM_COUNTRIES, MOCK_PRODUCTS, MOCK_REGIONS, MOCK_SECTORS } from '../../tests/utils/global-config-fixtures';

vi.mock('react-router-dom', () => ({
  useParams: () => ({}),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  ...pfTableStubs,
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <div>{children}</div>
        <button onClick={onClose}>Close modal</button>
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div data-testid="modal-title">{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div data-testid="modal-actions">{children}</div>,
  ModalVariant: { medium: 'medium', large: 'large', small: 'small' },
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../utils/commission', () => ({
  computeCommission: vi.fn().mockReturnValue(3.5),
}));

vi.mock('../api/queries', async (importOriginal) =>
  (await import('../../tests/utils/queries-mock')).createGlobalConfigQueriesMock(await importOriginal()));

// The hooks the page reads, configured per test (shared mock: tests/utils/queries-mock.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queriesMock = vi.mocked(await import('../api/queries')) as any;
const mockUseSystemSetting = queriesMock.useSystemSetting;
const mockUseSetSystemSetting = queriesMock.useSetSystemSetting;
const mockUseAllAccounts = queriesMock.useAllBrokers;
const mockUsePortfolios = queriesMock.usePortfolios;
const mockUseProducts = queriesMock.useProducts;
const mockUseMacroRegions = queriesMock.useMacroRegions;
const mockUseCountryPerfConfigs = queriesMock.useCountryPerfConfigs;
const mockUseSectorPerfConfigs = queriesMock.useSectorPerfConfigs;
const mockUseEquityPremiumConfigs = queriesMock.useEquityPremiumConfigs;
const mockUseBondPerfConfigs = queriesMock.useBondPerfConfigs;

import GlobalConfigPage from './GlobalConfigPage';

function setupDefaultMocks() {
  mockUseSystemSetting.mockReturnValue({ data: { value: '0.004' }, isError: false });
  mockUseSetSystemSetting.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false });
  mockUseAllAccounts.mockReturnValue(queryResult([]));
  mockUsePortfolios.mockReturnValue({ data: [] });
  mockUseProducts.mockReturnValue({ data: MOCK_PRODUCTS, refetch: vi.fn() });
  mockUseMacroRegions.mockReturnValue({ data: MOCK_REGIONS, refetch: vi.fn() });
  mockUseCountryPerfConfigs.mockReturnValue({ data: MOCK_COUNTRIES, refetch: vi.fn() });
  mockUseSectorPerfConfigs.mockReturnValue({ data: MOCK_SECTORS, refetch: vi.fn() });
  mockUseEquityPremiumConfigs.mockReturnValue({ data: MOCK_EQUITY_PREMIUM_COUNTRIES, refetch: vi.fn() });
  mockUseBondPerfConfigs.mockReturnValue({ data: MOCK_BOND_COUNTRIES, refetch: vi.fn() });
}

describe('GlobalConfigPage — EquityPremiumManager (Premium action)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the equity premium section with the country list', () => {
    render(<GlobalConfigPage />);
    expect(screen.getByText(/Premium action/i)).toBeInTheDocument();
    expect(screen.getByText('de')).toBeInTheDocument();
    expect(screen.getByText('Allemagne')).toBeInTheDocument();
    expect(screen.getByText('EWG')).toBeInTheDocument();
    expect(screen.getByText('EXX6.DE')).toBeInTheDocument();
  });

  it('shows "Aucun pays" when there are no countries', () => {
    mockUseEquityPremiumConfigs.mockReturnValue({ data: [], refetch: vi.fn() });
    render(<GlobalConfigPage />);
    expect(screen.getByText('Aucun pays')).toBeInTheDocument();
  });

  it('saving without a code shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le code est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without a label shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le nom est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without an equity ticker shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le ticker actions est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without a bond ticker shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    await user.type(screen.getByLabelText('Ticker actions (ETF pays)'), 'EWP');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le ticker obligations est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without an equity label shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    await user.type(screen.getByLabelText('Ticker actions (ETF pays)'), 'EWP');
    await user.type(screen.getByLabelText('Ticker obligations (ETF gouvernemental)'), 'IS0P.DE');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le nom des actions est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without a bond label shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    await user.type(screen.getByLabelText('Ticker actions (ETF pays)'), 'EWP');
    await user.type(screen.getByLabelText('Ticker obligations (ETF gouvernemental)'), 'IS0P.DE');
    await user.type(screen.getByLabelText('Nom actions'), 'Actions espagnoles (EWP)');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le nom des obligations est requis/i)).toBeInTheDocument();
  }, 10000);

  it('can create a country with valid data', async () => {
    const { createEquityPremiumConfig } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    await user.type(screen.getByLabelText('Nom actions'), 'Actions espagnoles (EWP)');
    await user.type(screen.getByLabelText('Ticker actions (ETF pays)'), 'EWP');
    await user.type(screen.getByLabelText('Nom obligations'), 'Obligations espagnoles');
    await user.type(screen.getByLabelText('Ticker obligations (ETF gouvernemental)'), 'IS0P.DE');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(createEquityPremiumConfig).toHaveBeenCalledWith({
      code: 'es', label: 'Espagne', equity_ticker: 'EWP', bond_ticker: 'IS0P.DE',
      equity_label: 'Actions espagnoles (EWP)', bond_label: 'Obligations espagnoles',
    });
  }, 10000);

  it('country code input converts to lowercase', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    const codeInput = screen.getByLabelText('Code');
    await user.type(codeInput, 'ES');
    expect((codeInput as HTMLInputElement).value).toBe('es');
  }, 10000);

  it('create country API error shows the returned detail message', async () => {
    const { createEquityPremiumConfig } = await import('../api/queries');
    vi.mocked(createEquityPremiumConfig).mockRejectedValueOnce({ response: { data: { detail: "Country 'de' already exists" } } });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Nom actions'), 'Actions allemandes (EWG)');
    await user.type(screen.getByLabelText('Ticker actions (ETF pays)'), 'EWG');
    await user.type(screen.getByLabelText('Nom obligations'), 'Bund (EXX6.DE)');
    await user.type(screen.getByLabelText('Ticker obligations (ETF gouvernemental)'), 'EXX6.DE');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    await rtlWaitFor(() => expect(screen.getByText(/already exists/i)).toBeInTheDocument());
  }, 10000);

  it('create country API error without detail uses fallback message', async () => {
    const { createEquityPremiumConfig } = await import('../api/queries');
    vi.mocked(createEquityPremiumConfig).mockRejectedValueOnce(new Error('Network error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle prime'));
    await user.type(screen.getByLabelText('Code'), 'es');
    await user.type(screen.getByLabelText('Nom'), 'Espagne');
    await user.type(screen.getByLabelText('Nom actions'), 'Actions espagnoles (EWP)');
    await user.type(screen.getByLabelText('Ticker actions (ETF pays)'), 'EWP');
    await user.type(screen.getByLabelText('Nom obligations'), 'Obligations espagnoles');
    await user.type(screen.getByLabelText('Ticker obligations (ETF gouvernemental)'), 'IS0P.DE');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    await rtlWaitFor(() => expect(screen.getByText(/Erreur lors de l'enregistrement/i)).toBeInTheDocument());
  }, 10000);

  it('shows edit modal with the code locked when clicking edit for a country', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Modifier prime de/i }));
    expect(screen.getByText(/Modifier la prime — de/i)).toBeInTheDocument();
    const codeInput = screen.getByLabelText('Code');
    expect((codeInput as HTMLInputElement).disabled).toBe(true);
    expect((codeInput as HTMLInputElement).value).toBe('de');
  }, 10000);

  it('can save an edited country', async () => {
    const { updateEquityPremiumConfig } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Modifier prime de/i }));
    const labelInput = screen.getByLabelText('Nom');
    await user.clear(labelInput);
    await user.type(labelInput, 'Allemagne (RFA)');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(updateEquityPremiumConfig).toHaveBeenCalledWith('de', {
      label: 'Allemagne (RFA)', equity_ticker: 'EWG', bond_ticker: 'EXX6.DE',
      equity_label: 'Actions allemandes (EWG)', bond_label: 'Bund (EXX6.DE)',
    });
  }, 10000);

  it('can delete a country with confirm', async () => {
    const { deleteEquityPremiumConfig } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer prime ch/i }));
    await user.click(screen.getByText('Supprimer'));
    expect(deleteEquityPremiumConfig).toHaveBeenCalledWith('ch');
  }, 10000);

  it('delete cancelled by user does not call deleteEquityPremiumConfig', async () => {
    const { deleteEquityPremiumConfig } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer prime ch/i }));
    await user.click(screen.getByText('Annuler'));
    expect(deleteEquityPremiumConfig).not.toHaveBeenCalled();
  }, 10000);

  it('delete blocked (last remaining country) shows the returned error message', async () => {
    const { deleteEquityPremiumConfig } = await import('../api/queries');
    vi.mocked(deleteEquityPremiumConfig).mockRejectedValueOnce({ response: { data: { detail: 'Cannot delete the last remaining equity premium country' } } });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer prime ch/i }));
    await user.click(screen.getByText('Supprimer'));
    await rtlWaitFor(() => expect(screen.getByText(/Cannot delete the last remaining equity premium country/i)).toBeInTheDocument());
  }, 10000);

  it('delete error without detail shows fallback message', async () => {
    const { deleteEquityPremiumConfig } = await import('../api/queries');
    vi.mocked(deleteEquityPremiumConfig).mockRejectedValueOnce(new Error('Unknown error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer prime ch/i }));
    await user.click(screen.getByText('Supprimer'));
    await rtlWaitFor(() => expect(screen.getByText(/Erreur lors de la suppression/i)).toBeInTheDocument());
  }, 10000);

  it('lists each equity premium country with every field in its column order, under its own count', () => {
    render(<GlobalConfigPage />);
    const row = screen.getByRole('button', { name: 'Modifier prime de' }).closest('tr')!;
    expect(Array.from(row.querySelectorAll('td')).map((td) => td.textContent).slice(0, -1)).toEqual(['de', 'Allemagne', 'Actions allemandes (EWG)', 'EWG', 'Bund (EXX6.DE)', 'EXX6.DE']);
    const manager = row.closest('table')!.parentElement!.parentElement!;
    expect(within(manager).getByText('2 pays')).toBeInTheDocument();
  });

  it('saving an edited equity premium country refreshes the list and closes the modal', async () => {
    const refetch = vi.fn();
    mockUseEquityPremiumConfigs.mockReturnValue({ data: MOCK_EQUITY_PREMIUM_COUNTRIES, refetch });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: 'Modifier prime de' }));
    await user.click(within(screen.getByTestId('modal')).getByText('Enregistrer'));
    await rtlWaitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('modal')).toBeNull();
  }, 10000);

  it('deleting a equity premium country asks to confirm with its code and name, then refreshes the list and closes', async () => {
    const { deleteEquityPremiumConfig } = await import('../api/queries');
    const refetch = vi.fn();
    mockUseEquityPremiumConfigs.mockReturnValue({ data: MOCK_EQUITY_PREMIUM_COUNTRIES, refetch });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: 'Supprimer prime ch' }));
    const confirm = screen.getByTestId('modal');
    expect(within(confirm).getByText('Supprimer le pays "ch — Suisse" ?')).toBeInTheDocument();
    await user.click(within(confirm).getByText('Supprimer'));
    expect(deleteEquityPremiumConfig).toHaveBeenCalledWith('ch');
    await rtlWaitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('modal')).toBeNull();
  }, 10000);
});
