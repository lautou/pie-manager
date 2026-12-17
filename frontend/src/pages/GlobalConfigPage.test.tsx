// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for ConfigGeneralePage — ProductManager and TTF rate.
 * Commission/regions/rebalancing/country-performance/sector-performance/equity-premium
 * coverage lives in the sibling GlobalConfigPage.<concern>.test.tsx files — each duplicates
 * this same full mock header since GlobalConfigPage always renders every manager at once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within, waitFor as rtlWaitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct } from '../../tests/utils/factories';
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

type User = ReturnType<typeof userEvent.setup>;

const setup = () => {
  const user = userEvent.setup({ delay: null });
  render(<GlobalConfigPage />);
  return user;
};
const openAddProduct = async (user: User) => {
  await user.click(screen.getByRole('button', { name: /Nouveau produit/ }));
  return screen.getByTestId('modal');
};
const openEditProduct = async (user: User, ticker = 'AAPL') => {
  await user.click(screen.getByRole('button', { name: `Modifier ${ticker}` }));
  return screen.getByTestId('modal');
};
const fillProduct = async (user: User, modal: HTMLElement, ticker: string, name: string) => {
  await user.type(within(modal).getByRole('textbox', { name: 'Ticker' }), ticker);
  await user.type(within(modal).getByRole('textbox', { name: 'Nom produit' }), name);
};
const saveProduct = (user: User, modal: HTMLElement) =>
  user.click(within(modal).getByRole('button', { name: 'Enregistrer' }));
const confirmDelete = async (user: User, ticker = 'AAPL') => {
  await user.click(screen.getByRole('button', { name: `Supprimer ${ticker}` }));
  const modal = screen.getByTestId('modal');
  await user.click(within(modal).getByRole('button', { name: 'Supprimer' }));
};
const productTable = () => screen.getByRole('button', { name: 'Modifier AAPL' }).closest('table')!;
const productRow = (ticker: string) => screen.getByRole('button', { name: `Modifier ${ticker}` }).closest('tr')!;
const productTickers = () =>
  Array.from(productTable().querySelectorAll('tbody tr td:first-child')).map(td => td.textContent);
const ttfSaveButton = () => document.querySelector('button.gc-ttf-save') as HTMLButtonElement;

describe('GlobalConfigPage — ProductManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders the products section with its product count and the Nouveau produit button', () => {
    setup();
    expect(screen.getByText(/Produits et frais financiers/i)).toBeInTheDocument();
    expect(screen.getByText('2 produit(s)')).toHaveClass('gc-count');
    expect(screen.getByRole('button', { name: /Nouveau produit/ })).toBeInTheDocument();
  });

  it('lists each product with its name, category badge, type and currency', () => {
    setup();
    const aapl = productRow('AAPL');
    expect(within(aapl).getByText('Apple Inc')).toBeInTheDocument();
    expect(within(aapl).getByText('Actif')).toHaveClass('gc-badge');
    expect(within(aapl).getByText('Action')).toBeInTheDocument();
    expect(within(aapl).getByText('USD')).toBeInTheDocument();
    const or = productRow('OR');
    expect(within(or).getByText('Or Physique')).toBeInTheDocument();
    expect(within(or).getByText('EUR')).toBeInTheDocument();
  });

  it('shows "Aucun produit" when product list is empty', () => {
    mockUseProducts.mockReturnValue({ data: [], refetch: vi.fn() });
    setup();
    expect(screen.getByText('Aucun produit')).toBeInTheDocument();
  });

  it('Type column shows fee_type for a Frais product and — when neither is set', () => {
    mockUseProducts.mockReturnValue({
      data: [
        makeProduct({ ticker: 'FRAIS.X', name: 'Frais X', category: 'Frais', fee_type: 'Courtage', currency: 'EUR', is_ttf_eligible: false }),
        makeProduct({ ticker: 'MYST', name: 'Mystery', category: 'Actif', currency: 'EUR', is_ttf_eligible: false }),
      ],
      refetch: vi.fn(),
    });
    setup();
    expect(within(productRow('FRAIS.X')).getByText('Courtage')).toBeInTheDocument();
    expect(within(productRow('MYST')).getByText('—')).toBeInTheDocument();
  });

  it('clicking a composable ticker (instrument_type=Action) opens its composition modal, and closing it clears the state', async () => {
    const user = setup();
    await user.click(within(productRow('AAPL')).getByText('AAPL'));
    expect(screen.getByTestId('modal-title')).toHaveTextContent('Composition — AAPL');
    await user.click(screen.getByText('Close modal'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  describe('sorting', () => {
    const SORT_PRODUCTS = [
      makeProduct({ ticker: 'AAPL', name: 'Zeta', category: 'Actif', currency: 'USD' }),
      makeProduct({ ticker: 'OR', name: 'Alpha', category: 'Frais', currency: 'EUR' }),
      makeProduct({ ticker: 'MSFT', name: 'Mid', category: 'Actif', currency: 'GBP' }),
    ];

    it.each([
      ['Ticker', 1, ['OR', 'MSFT', 'AAPL']],
      ['Nom', 1, ['OR', 'MSFT', 'AAPL']],
      ['Nom', 2, ['AAPL', 'MSFT', 'OR']],
      ['Catégorie', 1, ['AAPL', 'MSFT', 'OR']],
      ['Catégorie', 2, ['OR', 'AAPL', 'MSFT']],
      ['Devise', 1, ['OR', 'MSFT', 'AAPL']],
    ])('clicking the "%s" header %i time(s) orders the products as %j', async (header, clicks, expected) => {
      mockUseProducts.mockReturnValue({ data: SORT_PRODUCTS, refetch: vi.fn() });
      const user = setup();
      expect(productTickers()).toEqual(['AAPL', 'MSFT', 'OR']);
      const th = within(productTable()).getAllByRole('columnheader').find(h => h.textContent?.startsWith(header))!;
      for (let i = 0; i < clicks; i++) await user.click(th);
      expect(productTickers()).toEqual(expected);
    }, 10000);
  });

  describe('TTF rate card', () => {
    it('saving sends the typed percentage as a fraction and confirms the save for 2 seconds', async () => {
      // Fake timers so the 2 s reset runs inside the test, not whenever the run happens to last that long.
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const mockMutateAsync = vi.fn().mockResolvedValue({});
      mockUseSetSystemSetting.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false });
      const user = setup();
      const input = document.querySelector('input.gc-ttf-input') as HTMLInputElement;
      expect(input).toHaveValue(0.4);
      await user.clear(input);
      await user.type(input, '0.5');
      await user.click(ttfSaveButton());
      expect(mockMutateAsync).toHaveBeenCalledWith({ key: 'ttf_rate', value: '0.005' });
      expect(await screen.findByText('✓ Enregistrer')).toBe(ttfSaveButton());
      act(() => { vi.advanceTimersByTime(2000); });
      expect(ttfSaveButton()).toHaveTextContent(/^Enregistrer$/);
    }, 10000);

    it('the save button shows a pending label and is disabled while the save is in flight', () => {
      mockUseSetSystemSetting.mockReturnValue({ mutateAsync: vi.fn(), isPending: true });
      setup();
      expect(ttfSaveButton()).toHaveTextContent('Enregistrer…');
      expect(ttfSaveButton()).toBeDisabled();
    });
  });

  describe('add / edit modal', () => {
    it('Nouveau produit opens an add modal with blank fields, EUR currency and its save and cancel buttons', async () => {
      const user = setup();
      const modal = await openAddProduct(user);
      expect(within(modal).getByTestId('modal-title')).toHaveTextContent('Nouveau produit');
      expect(within(modal).getByRole('textbox', { name: 'Ticker' })).toHaveValue('');
      expect(within(modal).getByRole('textbox', { name: 'Devise' })).toHaveValue('EUR');
      expect(within(modal).getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
      expect(within(modal).getByRole('button', { name: 'Annuler' })).toBeInTheDocument();
    }, 10000);

    it('cancelling the modal closes it without saving', async () => {
      const { createProduct } = await import('../api/queries');
      const user = setup();
      const modal = await openAddProduct(user);
      await user.click(within(modal).getByRole('button', { name: 'Annuler' }));
      expect(screen.queryByTestId('modal')).toBeNull();
      expect(createProduct).not.toHaveBeenCalled();
    }, 10000);

    it.each([
      ['no ticker', '', '', null, 'Le ticker est requis'],
      ['no name', 'TEST', '', null, 'Le nom est requis'],
      ['no currency', 'TEST', 'Test Product', '', 'La devise est requise'],
    ])('saving with %s shows a validation error and saves nothing', async (_case, ticker, name, currency, expected) => {
      const { createProduct } = await import('../api/queries');
      const user = setup();
      const modal = await openAddProduct(user);
      if (ticker) await user.type(within(modal).getByRole('textbox', { name: 'Ticker' }), ticker);
      if (name) await user.type(within(modal).getByRole('textbox', { name: 'Nom produit' }), name);
      if (currency === '') await user.clear(within(modal).getByRole('textbox', { name: 'Devise' }));
      await saveProduct(user, modal);
      expect(within(modal).getByText(expected)).toHaveClass('gc-form-error');
      expect(createProduct).not.toHaveBeenCalled();
    }, 10000);

    it('creating a product sends the trimmed fields, refetches the list and closes the modal', async () => {
      const { createProduct } = await import('../api/queries');
      const refetch = vi.fn();
      mockUseProducts.mockReturnValue({ data: MOCK_PRODUCTS, refetch });
      const user = setup();
      const modal = await openAddProduct(user);
      await fillProduct(user, modal, 'TSLA', ' Tesla ');
      await saveProduct(user, modal);
      expect(createProduct).toHaveBeenCalledWith({
        ticker: 'TSLA', name: 'Tesla', category: 'Actif', instrument_type: null, fee_type: null, currency: 'EUR',
      });
      await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
      expect(refetch).toHaveBeenCalled();
    }, 10000);

    it.each([
      ['ticker', 'Ticker', 'tsla', 'TSLA'],
      ['currency', 'Devise', 'usd', 'USD'],
    ])('the %s input converts what is typed to uppercase', async (_case, label, typed, expected) => {
      const user = setup();
      const modal = await openAddProduct(user);
      const input = within(modal).getByRole('textbox', { name: label });
      await user.clear(input);
      await user.type(input, typed);
      expect(input).toHaveValue(expected);
    }, 10000);

    it('an instrument type chosen for an Actif product is sent with a null fee_type', async () => {
      const { createProduct } = await import('../api/queries');
      const user = setup();
      const modal = await openAddProduct(user);
      await fillProduct(user, modal, 'CW8', 'World');
      await user.selectOptions(within(modal).getByRole('combobox', { name: "Type d'instrument" }), 'ETF');
      await saveProduct(user, modal);
      expect(createProduct).toHaveBeenCalledWith(expect.objectContaining({ category: 'Actif', instrument_type: 'ETF', fee_type: null }));
    }, 10000);

    it('switching the category to Frais swaps the instrument type select for the fee type select', async () => {
      const user = setup();
      const modal = await openAddProduct(user);
      expect(within(modal).queryByRole('combobox', { name: 'Type de frais' })).toBeNull();
      await user.selectOptions(within(modal).getByRole('combobox', { name: 'Catégorie' }), 'Frais');
      expect(within(modal).getByRole('combobox', { name: 'Catégorie' })).toHaveValue('Frais');
      expect(within(modal).getByRole('combobox', { name: 'Type de frais' })).toBeInTheDocument();
      expect(within(modal).queryByRole('combobox', { name: "Type d'instrument" })).toBeNull();
    }, 10000);

    it.each([
      ['with a fee type sends it', 'Courtage', 'Courtage'],
      ['without a fee type sends fee_type null', null, null],
    ])('creating a Frais product %s, with a null instrument_type', async (_case, feeType, expected) => {
      const { createProduct } = await import('../api/queries');
      const user = setup();
      const modal = await openAddProduct(user);
      await fillProduct(user, modal, 'FRAIS.TEST', 'Frais Test');
      await user.selectOptions(within(modal).getByRole('combobox', { name: 'Catégorie' }), 'Frais');
      if (feeType) await user.selectOptions(within(modal).getByRole('combobox', { name: 'Type de frais' }), feeType);
      await saveProduct(user, modal);
      expect(createProduct).toHaveBeenCalledWith(expect.objectContaining({
        category: 'Frais', instrument_type: null, fee_type: expected,
      }));
    }, 10000);

    it('the edit modal is titled with the ticker, pre-fills the product and keeps the ticker read-only', async () => {
      const user = setup();
      const modal = await openEditProduct(user);
      expect(within(modal).getByTestId('modal-title')).toHaveTextContent('Modifier — AAPL');
      expect(within(modal).getByRole('textbox', { name: 'Ticker' })).toBeDisabled();
      expect(within(modal).getByRole('textbox', { name: 'Ticker' })).toHaveValue('AAPL');
      expect(within(modal).getByRole('textbox', { name: 'Nom produit' })).toHaveValue('Apple Inc');
      expect(within(modal).getByRole('combobox', { name: "Type d'instrument" })).toHaveValue('Action');
      expect(within(modal).getByRole('textbox', { name: 'Devise' })).toHaveValue('USD');
    }, 10000);

    it('editing a product without instrument_type/fee_type pre-fills empty selects', async () => {
      mockUseProducts.mockReturnValue({
        data: [makeProduct({ ticker: 'MYST', name: 'Mystery', category: 'Actif', currency: 'EUR', is_ttf_eligible: false })],
        refetch: vi.fn(),
      });
      const user = setup();
      const modal = await openEditProduct(user, 'MYST');
      expect(within(modal).getByRole('combobox', { name: "Type d'instrument" })).toHaveValue('');
    }, 10000);

    it('saving the edit modal sends updateProduct with the edited fields', async () => {
      const { updateProduct, createProduct } = await import('../api/queries');
      const user = setup();
      const modal = await openEditProduct(user);
      const nameInput = within(modal).getByRole('textbox', { name: 'Nom produit' });
      await user.clear(nameInput);
      await user.type(nameInput, 'Apple Updated');
      await saveProduct(user, modal);
      expect(updateProduct).toHaveBeenCalledWith('AAPL', {
        name: 'Apple Updated', category: 'Actif', instrument_type: 'Action', fee_type: null, currency: 'USD',
      });
      expect(createProduct).not.toHaveBeenCalled();
    }, 10000);

    it.each([
      ['an Actif product drops a stale fee_type', { category: 'Actif', instrument_type: 'ETF', fee_type: 'Courtage' }, { instrument_type: 'ETF', fee_type: null }],
      ['a Frais product drops a stale instrument_type', { category: 'Frais', instrument_type: 'ETF', fee_type: 'Courtage' }, { instrument_type: null, fee_type: 'Courtage' }],
    ])('saving an edited product keeps only the sub-classification of its category: %s', async (_case, fields, expected) => {
      const { updateProduct } = await import('../api/queries');
      mockUseProducts.mockReturnValue({
        data: [makeProduct({ ticker: 'MIX', name: 'Mixed', currency: 'EUR', ...fields } as any)],
        refetch: vi.fn(),
      });
      const user = setup();
      const modal = await openEditProduct(user, 'MIX');
      await saveProduct(user, modal);
      expect(updateProduct).toHaveBeenCalledWith('MIX', expect.objectContaining(expected));
    }, 10000);

    it.each([
      ['the API detail', { response: { data: { detail: 'Ticker already exists' } } }, 'Ticker already exists'],
      ['the fallback when the error has no detail', new Error('Network error'), "Erreur lors de l'enregistrement"],
    ])('a failed save keeps the modal open and shows %s', async (_case, error, expected) => {
      const { createProduct } = await import('../api/queries');
      vi.mocked(createProduct).mockRejectedValueOnce(error);
      const user = setup();
      const modal = await openAddProduct(user);
      await fillProduct(user, modal, 'TST', 'Test');
      await saveProduct(user, modal);
      expect(await within(modal).findByText(expected)).toHaveClass('gc-form-error');
    }, 10000);
  });

  describe('delete', () => {
    it('confirming deletes the product named in the confirmation, refetches and closes it', async () => {
      const { deleteProduct } = await import('../api/queries');
      const refetch = vi.fn();
      mockUseProducts.mockReturnValue({ data: MOCK_PRODUCTS, refetch });
      const user = setup();
      await user.click(screen.getByRole('button', { name: 'Supprimer AAPL' }));
      expect(screen.getByTestId('modal')).toHaveTextContent('Supprimer le produit "AAPL — Apple Inc" ?');
      await user.click(within(screen.getByTestId('modal')).getByRole('button', { name: 'Supprimer' }));
      expect(deleteProduct).toHaveBeenCalledWith('AAPL');
      await rtlWaitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
      expect(refetch).toHaveBeenCalled();
    }, 10000);

    it('cancelling the confirmation deletes nothing', async () => {
      const { deleteProduct } = await import('../api/queries');
      const user = setup();
      await user.click(screen.getByRole('button', { name: 'Supprimer AAPL' }));
      await user.click(within(screen.getByTestId('modal')).getByRole('button', { name: 'Annuler' }));
      expect(deleteProduct).not.toHaveBeenCalled();
      expect(screen.queryByTestId('modal')).toBeNull();
    }, 10000);

    it.each([
      ['the API detail (product used in transactions)', { response: { data: { detail: 'Ce produit est utilisé dans 3 transaction(s).' } } }, 'Ce produit est utilisé dans 3 transaction(s).'],
      ['the fallback for an error without detail', new Error('Unknown error'), 'Erreur lors de la suppression'],
      ['the fallback for an error without any response', {}, 'Erreur lors de la suppression'],
    ])('a failed delete shows %s in a danger alert', async (_case, error, expected) => {
      const { deleteProduct } = await import('../api/queries');
      vi.mocked(deleteProduct).mockRejectedValueOnce(error);
      const user = setup();
      await confirmDelete(user);
      const message = await screen.findByText(expected);
      expect(message.closest('[role="alert"]')).toHaveTextContent('Erreur suppression');
    }, 10000);
  });

  it('checking the TTF-eligible checkbox for a product calls updateProduct', async () => {
    const { updateProduct } = await import('../api/queries');
    const user = setup();
    await user.click(screen.getByRole('checkbox', { name: 'TTF éligible AAPL' }));
    expect(updateProduct).toHaveBeenCalledWith('AAPL', { is_ttf_eligible: true });
  }, 10000);
});
