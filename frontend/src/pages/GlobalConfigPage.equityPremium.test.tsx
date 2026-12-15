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

const mockUseSystemSetting = vi.fn();
const mockUseSetSystemSetting = vi.fn();
const mockUseAllAccounts = vi.fn();
const mockUsePortfolios = vi.fn();
const mockUseProducts = vi.fn();
const mockUseMacroRegions = vi.fn();
const mockUseCountryPerfConfigs = vi.fn();
const mockUseSectorPerfConfigs = vi.fn();
const mockUseEquityPremiumConfigs = vi.fn();
const mockUseBondPerfConfigs = vi.fn();

vi.mock('../api/queries', () => ({
  useSystemSetting: (...args: any[]) => mockUseSystemSetting(...args),
  useSetSystemSetting: (...args: any[]) => mockUseSetSystemSetting(...args),
  useAllBrokers: (...args: any[]) => mockUseAllAccounts(...args),
  usePortfolios: (...args: any[]) => mockUsePortfolios(...args),
  useProducts: (...args: any[]) => mockUseProducts(...args),
  createBrokerAPI: vi.fn().mockResolvedValue({ id: 99, name: 'Test', currency: 'EUR', portfolio_ids: [], color: null }),
  updateBrokerAPI: vi.fn().mockResolvedValue({}),
  deleteBrokerAPI: vi.fn().mockResolvedValue(undefined),
  updateBrokerPortfoliosAPI: vi.fn().mockResolvedValue({}),
  updateBrokerDefaultFeesAPI: vi.fn().mockResolvedValue({}),
  createProduct: vi.fn().mockResolvedValue({}),
  updateProduct: vi.fn().mockResolvedValue({}),
  deleteProduct: vi.fn().mockResolvedValue(undefined),
  useEtfComposition: () => ({ data: undefined, isLoading: false }),
  useMacroRegions: (...args: any[]) => mockUseMacroRegions(...args),
  createMacroRegion: vi.fn().mockResolvedValue({}),
  updateMacroRegion: vi.fn().mockResolvedValue({}),
  deleteMacroRegion: vi.fn().mockResolvedValue(undefined),
  useCountryPerfConfigs: (...args: any[]) => mockUseCountryPerfConfigs(...args),
  createCountryPerfConfig: vi.fn().mockResolvedValue({}),
  updateCountryPerfConfig: vi.fn().mockResolvedValue({}),
  deleteCountryPerfConfig: vi.fn().mockResolvedValue(undefined),
  useSectorPerfConfigs: (...args: any[]) => mockUseSectorPerfConfigs(...args),
  createSectorPerfConfig: vi.fn().mockResolvedValue({}),
  updateSectorPerfConfig: vi.fn().mockResolvedValue({}),
  deleteSectorPerfConfig: vi.fn().mockResolvedValue(undefined),
  useEquityPremiumConfigs: (...args: any[]) => mockUseEquityPremiumConfigs(...args),
  createEquityPremiumConfig: vi.fn().mockResolvedValue({}),
  updateEquityPremiumConfig: vi.fn().mockResolvedValue({}),
  deleteEquityPremiumConfig: vi.fn().mockResolvedValue(undefined),
  useBondPerfConfigs: (...args: any[]) => mockUseBondPerfConfigs(...args),
  createBondPerfConfig: vi.fn().mockResolvedValue({}),
  updateBondPerfConfig: vi.fn().mockResolvedValue({}),
  deleteBondPerfConfig: vi.fn().mockResolvedValue(undefined),
}));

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

const MOCK_PRODUCTS = [
  { ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', instrument_type: 'Action', currency: 'USD', is_ttf_eligible: false },
  { ticker: 'OR', name: 'Or Physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR', is_ttf_eligible: false },
];

const MOCK_REGIONS = [
  { code: 'us', label: 'États-Unis', equity_ticker: '^SPXEW', bond_ticker: 'GOVT', equity_label: 'S&P 500 Equal Weight', bond_label: 'Obligations Trésor américain' },
  { code: 'fr', label: 'France', equity_ticker: '^FCHI', bond_ticker: 'MTE.PA', equity_label: 'CAC 40', bond_label: 'Obligations zone euro' },
];

// Deliberately different codes from MOCK_REGIONS (us/fr) — both managers render on the
// same page, so a shared code would make e.g. getByRole('button', { name: /Modifier us/i })
// match two buttons at once.
const MOCK_COUNTRIES = [
  { code: 'jp', label: 'Japon', index_ticker: '^N225', currency: 'JPY', index_label: 'Nikkei 225' },
  { code: 'gb', label: 'Royaume-Uni', index_ticker: '^FTSE', currency: 'GBP', index_label: 'FTSE 100' },
];

// Deliberately different codes from MOCK_REGIONS/MOCK_COUNTRIES (us/fr/jp/gb) — all three
// managers render on the same page, so a shared code would collide on aria-label queries.
const MOCK_SECTORS = [
  { code: 'or', label: 'Or', index_ticker: 'GC=F', currency: 'USD', index_label: 'Or (COMEX)' },
  { code: 'petrole', label: 'Pétrole', index_ticker: 'CL=F', currency: 'USD', index_label: 'Pétrole (WTI)' },
];

// Deliberately different codes from MOCK_REGIONS/MOCK_COUNTRIES/MOCK_SECTORS (us/fr/jp/gb/or/
// petrole) — all four managers render on the same page, so a shared code would collide on
// aria-label queries (this is exactly the pitfall the "prime {code}" aria-label disambiguates
// against in the real component).
const MOCK_EQUITY_PREMIUM_COUNTRIES = [
  { code: 'de', label: 'Allemagne', equity_ticker: 'EWG', bond_ticker: 'EXX6.DE', equity_label: 'Actions allemandes (EWG)', bond_label: 'Bund (EXX6.DE)' },
  { code: 'ch', label: 'Suisse', equity_ticker: 'EWL', bond_ticker: 'CSBGC0.SW', equity_label: 'Actions suisses (EWL)', bond_label: 'Obligations suisses (CSBGC0.SW)' },
];

// Deliberately different codes from every other manager's mock data on this page (us/fr/jp/gb/
// or/petrole/de/ch/es) — all five managers render on the same page, so a shared code would
// collide on aria-label queries (see "obligation {code}"'s own disambiguation rule).
const MOCK_BOND_COUNTRIES = [
  { code: 'nz', label: 'Nouvelle-Zélande', index_ticker: 'NZGB.AX', currency: 'NZD', index_label: "Obligations d'État néo-zélandaises" },
  { code: 'kr', label: 'Corée du Sud', index_ticker: '148070.KS', currency: 'KRW', index_label: "Obligations d'État coréennes 10 ans" },
];

function setupDefaultMocks() {
  mockUseSystemSetting.mockReturnValue({ data: { value: '0.004' }, isError: false });
  mockUseSetSystemSetting.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false });
  mockUseAllAccounts.mockReturnValue({ data: [], isLoading: false });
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
});
