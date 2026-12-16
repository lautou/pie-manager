// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for ConfigGeneralePage — RegionManager (Indicateurs macro).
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

vi.mock('../hooks/useSortable', () => ({
  useSortable: ({ data }: any) => ({
    sorted: data ?? [],
    sortCol: 'name',
    sortDir: 'asc',
    toggle: vi.fn(),
    indicator: () => ' ▲',
    thStyle: () => ({ cursor: 'pointer' }),
  }),
}));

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

describe('GlobalConfigPage — RegionManager (Indicateurs macro)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the macro indicators section with the region list and shared ticker fields', () => {
    render(<GlobalConfigPage />);
    expect(screen.getByText(/Indicateurs macro/i)).toBeInTheDocument();
    expect(screen.getByText('us')).toBeInTheDocument();
    expect(screen.getByText('États-Unis')).toBeInTheDocument();
    expect(screen.getByText('^SPXEW')).toBeInTheDocument();
    expect(screen.getByText('S&P 500 Equal Weight')).toBeInTheDocument();
    expect(screen.getByText('Obligations Trésor américain')).toBeInTheDocument();
    expect(screen.getByLabelText('Ticker Pétrole')).toBeInTheDocument();
    expect(screen.getByLabelText('Nom Pétrole')).toBeInTheDocument();
    expect(screen.getByLabelText('Ticker Or')).toBeInTheDocument();
    expect(screen.getByLabelText('Nom Or')).toBeInTheDocument();
    expect(screen.getByLabelText('Durée de la moyenne mobile (années)')).toBeInTheDocument();
  });

  it('shows "Aucune région" when there are no regions', () => {
    mockUseMacroRegions.mockReturnValue({ data: [], refetch: vi.fn() });
    render(<GlobalConfigPage />);
    expect(screen.getByText('Aucune région')).toBeInTheDocument();
  });

  it('saving without a code shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le code est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without a label shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le nom est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without an equity ticker shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le ticker actions est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without a bond ticker shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Ticker actions'), '^GDAXI');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le ticker obligations est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without an equity label shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Ticker actions'), '^GDAXI');
    await user.type(screen.getByLabelText('Ticker obligations'), 'BUND');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le nom des actions est requis/i)).toBeInTheDocument();
  }, 10000);

  it('saving without a bond label shows validation error', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Ticker actions'), '^GDAXI');
    await user.type(screen.getByLabelText('Ticker obligations'), 'BUND');
    await user.type(screen.getByLabelText('Nom actions'), 'DAX 40');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(screen.getByText(/Le nom des obligations est requis/i)).toBeInTheDocument();
  }, 10000);

  it('can create a region with valid data', async () => {
    const { createMacroRegion } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Ticker actions'), '^GDAXI');
    await user.type(screen.getByLabelText('Ticker obligations'), 'BUND');
    await user.type(screen.getByLabelText('Nom actions'), 'DAX 40');
    await user.type(screen.getByLabelText('Nom obligations'), 'Bund 10 ans');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(createMacroRegion).toHaveBeenCalledWith({
      code: 'de', label: 'Allemagne', equity_ticker: '^GDAXI', bond_ticker: 'BUND',
      equity_label: 'DAX 40', bond_label: 'Bund 10 ans',
    });
  }, 10000);

  it('region code input converts to lowercase', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    const codeInput = screen.getByLabelText('Code');
    await user.type(codeInput, 'DE');
    expect((codeInput as HTMLInputElement).value).toBe('de');
  }, 10000);

  it('create region API error shows the returned detail message', async () => {
    const { createMacroRegion } = await import('../api/queries');
    vi.mocked(createMacroRegion).mockRejectedValueOnce({ response: { data: { detail: "Region 'de' already exists" } } });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Ticker actions'), '^GDAXI');
    await user.type(screen.getByLabelText('Ticker obligations'), 'BUND');
    await user.type(screen.getByLabelText('Nom actions'), 'DAX 40');
    await user.type(screen.getByLabelText('Nom obligations'), 'Bund 10 ans');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    await rtlWaitFor(() => expect(screen.getByText(/already exists/i)).toBeInTheDocument());
  }, 10000);

  it('create region API error without detail uses fallback message', async () => {
    const { createMacroRegion } = await import('../api/queries');
    vi.mocked(createMacroRegion).mockRejectedValueOnce(new Error('Network error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByText('Nouvelle région'));
    await user.type(screen.getByLabelText('Code'), 'de');
    await user.type(screen.getByLabelText('Nom'), 'Allemagne');
    await user.type(screen.getByLabelText('Ticker actions'), '^GDAXI');
    await user.type(screen.getByLabelText('Ticker obligations'), 'BUND');
    await user.type(screen.getByLabelText('Nom actions'), 'DAX 40');
    await user.type(screen.getByLabelText('Nom obligations'), 'Bund 10 ans');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    await rtlWaitFor(() => expect(screen.getByText(/Erreur lors de l'enregistrement/i)).toBeInTheDocument());
  }, 10000);

  it('shows edit modal with the code locked when clicking edit for a region', async () => {
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Modifier us/i }));
    expect(screen.getByText(/Modifier la région — us/i)).toBeInTheDocument();
    const codeInput = screen.getByLabelText('Code');
    expect((codeInput as HTMLInputElement).disabled).toBe(true);
    expect((codeInput as HTMLInputElement).value).toBe('us');
  }, 10000);

  it('can save an edited region', async () => {
    const { updateMacroRegion } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Modifier us/i }));
    const labelInput = screen.getByLabelText('Nom');
    await user.clear(labelInput);
    await user.type(labelInput, 'USA');
    const modal = screen.getByTestId('modal');
    await user.click(within(modal).getByText('Enregistrer'));
    expect(updateMacroRegion).toHaveBeenCalledWith('us', {
      label: 'USA', equity_ticker: '^SPXEW', bond_ticker: 'GOVT',
      equity_label: 'S&P 500 Equal Weight', bond_label: 'Obligations Trésor américain',
    });
  }, 10000);

  it('can delete a region with confirm', async () => {
    const { deleteMacroRegion } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer fr/i }));
    await user.click(screen.getByText('Supprimer'));
    expect(deleteMacroRegion).toHaveBeenCalledWith('fr');
  }, 10000);

  it('delete cancelled by user does not call deleteMacroRegion', async () => {
    const { deleteMacroRegion } = await import('../api/queries');
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer fr/i }));
    await user.click(screen.getByText('Annuler'));
    expect(deleteMacroRegion).not.toHaveBeenCalled();
  }, 10000);

  it('delete blocked (last remaining region) shows the returned error message', async () => {
    const { deleteMacroRegion } = await import('../api/queries');
    vi.mocked(deleteMacroRegion).mockRejectedValueOnce({ response: { data: { detail: 'Cannot delete the last remaining region' } } });
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer fr/i }));
    await user.click(screen.getByText('Supprimer'));
    await rtlWaitFor(() => expect(screen.getByText(/Cannot delete the last remaining region/i)).toBeInTheDocument());
  }, 10000);

  it('delete error without detail shows fallback message', async () => {
    const { deleteMacroRegion } = await import('../api/queries');
    vi.mocked(deleteMacroRegion).mockRejectedValueOnce(new Error('Unknown error'));
    const user = userEvent.setup({ delay: null });
    render(<GlobalConfigPage />);
    await user.click(screen.getByRole('button', { name: /Supprimer fr/i }));
    await user.click(screen.getByText('Supprimer'));
    await rtlWaitFor(() => expect(screen.getByText(/Erreur lors de la suppression/i)).toBeInTheDocument());
  }, 10000);
});
