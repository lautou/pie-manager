// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for AdminPage: the assigned-accounts checkboxes and the pool manager (table, edit popup,
 * delete confirmation, tickers panel).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct } from '../../tests/utils/factories';
import { DEFAULT_ENTITY_COLOR } from '../theme/chartPalette';
import { formatPct1 } from '../utils/format';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => mockNavigate,
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Modal: ({ children, isOpen, onClose }: any) => (isOpen ? (
    <div data-testid="modal">
      {onClose && <button aria-label="Fermer" onClick={onClose}>✕</button>}
      {children}
    </div>
  ) : null),
  ModalHeader: ({ title }: any) => <div data-testid="modal-title">{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div data-testid="modal-actions">{children}</div>,
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

const mockUsePools = vi.fn();
const mockUsePoolProducts = vi.fn();
const mockUseProducts = vi.fn();
const mockUseAllBrokers = vi.fn();

vi.mock('../api/queries', async () => (await import('../../tests/utils/queries-mock')).withMutationHooks({
  usePools: (...args: any[]) => mockUsePools(...args),
  usePoolProducts: (...args: any[]) => mockUsePoolProducts(...args),
  useProducts: (...args: any[]) => mockUseProducts(...args),
  useAllBrokers: (...args: any[]) => mockUseAllBrokers(...args),
  createPool: vi.fn().mockResolvedValue({ id: 3, portfolio_id: 1, name: 'TestPool', strategy: 'Defensive', target_pct: 0.4, is_active: true, color: '#ff0000' }),
  updatePool: vi.fn().mockResolvedValue({}),
  deletePool: vi.fn().mockResolvedValue(undefined),
  addTickerToPool: vi.fn().mockResolvedValue(undefined),
  removeTickerFromPool: vi.fn().mockResolvedValue(undefined),
  updateBrokerPortfoliosAPI: vi.fn().mockResolvedValue({}),
}));

import {
  createPool, updatePool, deletePool, addTickerToPool, updateBrokerPortfoliosAPI,
} from '../api/queries';
import AdminPage from './AdminPage';

const mockPool = { id: 1, portfolio_id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, is_active: true, product_count: 3 };
const orPool = { id: 2, portfolio_id: 1, name: 'Or', strategy: 'Defensive', target_pct: 0.10, is_active: false, product_count: 0 };


beforeEach(() => {
  vi.clearAllMocks();
  mockUsePools.mockReturnValue({ data: [mockPool] });
  mockUsePoolProducts.mockReturnValue({ data: [] });
  mockUseProducts.mockReturnValue({ data: [makeProduct({ ticker: 'AAPL', name: 'Apple Inc', currency: 'USD' })] });
  mockUseAllBrokers.mockReturnValue(queryResult([]));
});

type User = ReturnType<typeof userEvent.setup>;
const setup = () => {
  const user = userEvent.setup({ delay: null });
  render(<AdminPage />);
  return user;
};

const poolRow = (name: string) => screen.getByText(name).closest('tr')!;
/** Opens a pool's edit popup the only way there is: its ✏️ button. */
const editPool = (user: User, name: string) => user.click(within(poolRow(name)).getByRole('button', { name: '✏️' }));
const poolRowNames = () =>
  Array.from(document.querySelectorAll('tbody tr td:first-child')).map(td => td.textContent);
// The pool popup (the delete confirmation is another modal).
const poolForm = () =>
  (document.querySelector('.adm-pool-form-fields')?.closest('[data-testid="modal"]') ?? null) as HTMLElement;
const tickersPanel = () => document.querySelector('.adm-tickers-panel') as HTMLElement | null;
const errorText = (detail?: string) => (detail ? { response: { data: { detail } } } : new Error('network'));

const openNewPoolForm = async (user: User) => {
  await user.click(screen.getByRole('button', { name: /Nouveau pool/ }));
  return poolForm();
};

const fillNewPool = async (user: User, name: string, target: string) => {
  const form = await openNewPoolForm(user);
  await user.type(within(form).getByRole('textbox'), name);
  const pct = within(form).getByRole('spinbutton');
  await user.clear(pct);
  await user.type(pct, target);
  await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
};

const openDeleteModal = async (user: User, name = 'Asie') => {
  await user.click(within(poolRow(name)).getByRole('button', { name: '🗑' }));
  return screen.getByTestId('modal');
};

const searchTicker = async (user: User, text: string) => {
  await editPool(user, 'Asie');
  await user.type(screen.getByPlaceholderText('Rechercher un actif'), text);
};

describe('AdminPage — layout', () => {
  it('renders the title, both cards and the pool count', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Paramètres' })).toBeInTheDocument();
    expect(screen.getByText('🔗 Comptes assignés')).toBeInTheDocument();
    expect(screen.getByText('⚖️ Gestion des pools')).toBeInTheDocument();
    expect(screen.getByText('1 pool(s)')).toBeInTheDocument();
  });
});

describe('AdminPage — pools table', () => {
  it('shows each pool with its strategy, target percentage, product count and active state', () => {
    mockUsePools.mockReturnValue({ data: [mockPool, orPool] });
    setup();
    const asie = poolRow('Asie');
    expect(within(asie).getByText('Offensive')).toHaveClass('adm-strategy-offensive');
    expect(within(asie).getByText(formatPct1(25))).toBeInTheDocument();
    expect(within(asie).getByText('3')).toBeInTheDocument();
    expect(within(asie).getByText('✅')).toBeInTheDocument();
    const or = poolRow('Or');
    expect(within(or).getByText('Defensive')).toHaveClass('adm-strategy-defensive');
    expect(within(or).getByText(formatPct1(10))).toBeInTheDocument();
    expect(within(or).getByText('⏸️')).toBeInTheDocument();
    expect(screen.getByText('2 pool(s)')).toHaveClass('adm-count');
  });

  it('flags a pool with no product', () => {
    mockUsePools.mockReturnValue({ data: [orPool] });
    setup();
    const empty = within(poolRow('Or')).getByText('⚠️ 0');
    expect(empty).toHaveClass('adm-pool-empty');
    expect(empty).toHaveAttribute('title', 'Aucun produit dans ce pool');
  });

  it.each([
    ['Nom', 1, ['Or', 'Asie']],
    ['Stratégie', 1, ['Or', 'Asie']],
    ['Stratégie', 2, ['Asie', 'Or']],
    ['Cible (%)', 1, ['Or', 'Asie']],
    ['Cible (%)', 2, ['Asie', 'Or']],
    ['Produits', 1, ['Or', 'Asie']],
    ['Produits', 2, ['Asie', 'Or']],
    ['Actif', 1, ['Or', 'Asie']],
    ['Actif', 2, ['Asie', 'Or']],
  ])('clicking the "%s" header %i time(s) sorts the rows as %j', async (header, clicks, expected) => {
    mockUsePools.mockReturnValue({ data: [mockPool, orPool] });
    const user = setup();
    expect(poolRowNames()).toEqual(['Asie', 'Or']);
    const th = screen.getAllByRole('columnheader').find(h => h.textContent?.startsWith(header))!;
    for (let i = 0; i < clicks; i++) await user.click(th);
    expect(poolRowNames()).toEqual(expected);
  });
});

describe('AdminPage — pool popup', () => {
  it('opens a blank "Nouveau pool" popup with the default strategy, target and colour', async () => {
    const user = setup();
    const form = await openNewPoolForm(user);
    expect(within(form).getByText('Nouveau pool')).toBeInTheDocument();
    expect(within(form).getByRole('textbox')).toHaveValue('');
    expect(within(form).getByRole('combobox')).toHaveValue('Offensive');
    expect(within(form).getByRole('spinbutton')).toHaveValue(25);
    expect(within(form).getByText(DEFAULT_ENTITY_COLOR)).toBeInTheDocument();
  });

  it('a new pool has no products panel yet, only a hint that products come once it is saved', async () => {
    const user = setup();
    const form = await openNewPoolForm(user);
    expect(within(form).getByText("Vous pourrez ajouter des produits à ce pool après l'avoir enregistré.")).toHaveClass('adm-hint');
    expect(tickersPanel()).toBeNull();
    expect(mockUsePoolProducts).toHaveBeenLastCalledWith(null);
  });

  it('the edit button opens the popup filled with the pool and its products, and saving sends updatePool', async () => {
    const user = setup();
    await editPool(user, 'Asie');
    const form = poolForm();
    expect(within(form).getByText('Modifier le pool — Asie')).toBeInTheDocument();
    expect(within(form).getByDisplayValue('Asie')).toHaveClass('adm-input-w160');
    expect(within(form).getByRole('spinbutton')).toHaveValue(25);
    expect(within(form).getByText('Actifs du pool Asie')).toBeInTheDocument();
    expect(mockUsePoolProducts).toHaveBeenLastCalledWith(1);
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(updatePool).toHaveBeenCalledWith(1, {
      name: 'Asie', strategy: 'Offensive', target_pct: 0.25, color: DEFAULT_ENTITY_COLOR,
    }));
    expect(createPool).not.toHaveBeenCalled();
    expect(poolForm()).toBeNull();
  });

  it('editing a pool keeps a fractional target as typed, so saving does not round it', async () => {
    mockUsePools.mockReturnValue({ data: [{ ...mockPool, target_pct: 0.125 }] });
    const user = setup();
    expect(within(poolRow('Asie')).getByText(formatPct1(12.5))).toBeInTheDocument();
    await editPool(user, 'Asie');
    const form = poolForm();
    expect(within(form).getByRole('spinbutton')).toHaveValue(12.5);
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(updatePool).toHaveBeenCalledWith(1, expect.objectContaining({ target_pct: 0.125 })));
  });

  it('creating a pool sends the typed name, strategy, target and colour, then edits the new pool\'s products', async () => {
    const user = setup();
    const form = await openNewPoolForm(user);
    await user.type(within(form).getByRole('textbox'), '  TestPool ');
    await user.selectOptions(within(form).getByRole('combobox'), 'Defensive');
    const pct = within(form).getByRole('spinbutton');
    await user.clear(pct);
    await user.type(pct, '40');
    fireEvent.change(form.querySelector('input[type="color"]')!, { target: { value: '#ff0000' } });
    expect(within(form).getByText('#ff0000')).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(createPool).toHaveBeenCalledWith({
      portfolio_id: 1, name: 'TestPool', strategy: 'Defensive', target_pct: 0.4, is_active: true, color: '#ff0000',
    }));
    expect(await within(poolForm()).findByText('Modifier le pool — TestPool')).toBeInTheDocument();
    expect(within(tickersPanel()!).getByText('Actifs du pool TestPool')).toBeInTheDocument();
    expect(mockUsePoolProducts).toHaveBeenLastCalledWith(3);
  });

  it('an empty name shows "Le nom est requis" and saves nothing', async () => {
    const user = setup();
    const form = await openNewPoolForm(user);
    await user.click(within(form).getByRole('button', { name: 'Enregistrer' }));
    expect(within(form).getByText('Le nom est requis')).toBeInTheDocument();
    expect(createPool).not.toHaveBeenCalled();
  });

  it('a target outside 0-100% shows an error and saves nothing', async () => {
    const user = setup();
    await fillNewPool(user, 'ValidName', '150');
    expect(screen.getByText('Cible invalide (0–100%)')).toBeInTheDocument();
    expect(createPool).not.toHaveBeenCalled();
  });

  it('a 0% target is valid (a pool kept at 0%, like a legacy one)', async () => {
    const user = setup();
    await fillNewPool(user, 'ValidName', '0');
    expect(screen.queryByText('Cible invalide (0–100%)')).not.toBeInTheDocument();
    expect(createPool).toHaveBeenCalledWith(expect.objectContaining({ name: 'ValidName', target_pct: 0 }));
  });

  it.each([
    ['the API detail', 'Pool already exists', 'Pool already exists'],
    ['"Erreur" when the error has no detail', undefined, 'Erreur'],
  ])('a failed save keeps the form open and shows %s', async (_case, detail, expected) => {
    vi.mocked(createPool).mockRejectedValueOnce(errorText(detail));
    const user = setup();
    await fillNewPool(user, 'DuplicatePool', '25');
    expect(await within(poolForm()).findByText(expected)).toBeInTheDocument();
  });

  it.each(['Annuler', 'Fermer'])('"%s" closes the popup without saving', async (button) => {
    const user = setup();
    const form = await openNewPoolForm(user);
    await user.type(within(form).getByRole('textbox'), 'Unsaved');
    await user.click(within(form).getByRole('button', { name: button }));
    expect(poolForm()).toBeNull();
    expect(createPool).not.toHaveBeenCalled();
  });
});

describe('AdminPage — pool deletion', () => {
  it('the delete button asks for confirmation naming the pool', async () => {
    const user = setup();
    const modal = await openDeleteModal(user);
    expect(within(modal).getByText(/Supprimer le pool "Asie" \?/)).toBeInTheDocument();
    expect(deletePool).not.toHaveBeenCalled();
  });

  it('confirming deletes the pool and closes the modal', async () => {
    const user = setup();
    const modal = await openDeleteModal(user);
    await user.click(within(modal).getByRole('button', { name: 'Supprimer' }));
    expect(deletePool).toHaveBeenCalledWith(1);
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('cancel closes the modal without deleting', async () => {
    const user = setup();
    const modal = await openDeleteModal(user);
    await user.click(within(modal).getByRole('button', { name: 'Annuler' }));
    expect(deletePool).not.toHaveBeenCalled();
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it.each([
    ['the API detail', 'Cannot delete pool with positions', 'Cannot delete pool with positions'],
    ['"Erreur suppression" when the error has no detail', undefined, 'Erreur suppression'],
  ])('a failed delete shows %s in an alert', async (_case, detail, expected) => {
    vi.mocked(deletePool).mockRejectedValueOnce(errorText(detail));
    const user = setup();
    const modal = await openDeleteModal(user);
    await user.click(within(modal).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });
});

describe('AdminPage — pool tickers panel', () => {
  it('the ✏️ button opens the edit popup, products included', async () => {
    const user = setup();
    await editPool(user, 'Asie');
    expect(within(poolForm()).getByText('Modifier le pool — Asie')).toBeInTheDocument();
    expect(within(tickersPanel()!).getByText('Actifs du pool Asie')).toBeInTheDocument();
    expect(within(tickersPanel()!).getByText('Chaque ajout ou retrait de produit est enregistré immédiatement.')).toBeInTheDocument();
    expect(within(poolRow('Asie')).getByRole('button', { name: '✏️' })).toHaveAttribute('title', 'Modifier le pool et ses produits');
    expect(mockUsePoolProducts).toHaveBeenLastCalledWith(1);
  });

  it('clicking elsewhere on a row opens nothing', async () => {
    const user = setup();
    await user.click(poolRow('Asie'));
    await user.click(screen.getByText('Asie'));
    expect(poolForm()).toBeNull();
  });

  it('cancelling the popup closes the products panel too', async () => {
    const user = setup();
    await editPool(user, 'Asie');
    await user.click(within(poolForm()).getByRole('button', { name: 'Annuler' }));
    expect(tickersPanel()).toBeNull();
    expect(poolForm()).toBeNull();
  });

  it('a products error stays in its popup: reopening the pool starts without it', async () => {
    vi.mocked(addTickerToPool).mockRejectedValueOnce(errorText('Ticker already assigned'));
    const user = setup();
    await searchTicker(user, 'AAPL');
    await user.click(screen.getByText('+ Ajouter'));
    expect(await within(tickersPanel()!).findByText('Ticker already assigned')).toBeInTheDocument();
    await user.click(within(poolForm()).getByRole('button', { name: 'Fermer' }));
    await editPool(user, 'Asie');
    expect(screen.queryByText('Ticker already assigned')).toBeNull();
  });

  it('editing another pool starts from an empty search', async () => {
    mockUsePools.mockReturnValue({ data: [mockPool, orPool] });
    const user = setup();
    await searchTicker(user, 'apple');
    await editPool(user, 'Or');
    expect(within(tickersPanel()!).getByText('Actifs du pool Or')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Rechercher un actif')).toHaveValue('');
  });

  it('says when the pool has no ticker', async () => {
    const user = setup();
    await editPool(user, 'Asie');
    expect(within(tickersPanel()!).getByText('Aucune position dans ce pool.')).toBeInTheDocument();
  });

  it('lists the pool\'s tickers', async () => {
    mockUsePoolProducts.mockReturnValue({ data: [{ pool_id: 1, ticker: 'AAPL' }] });
    const user = setup();
    await editPool(user, 'Asie');
    const chip = within(tickersPanel()!).getByText('AAPL');
    expect(chip).toHaveClass('adm-chip');
    expect(within(tickersPanel()!).queryByText('Aucune position dans ce pool.')).toBeNull();
  });

  it('typing a search lists the matching products not yet in the pool', async () => {
    const user = setup();
    await searchTicker(user, 'apple');
    const result = within(tickersPanel()!).getByText('AAPL').closest('.adm-result')!;
    expect(result).toHaveTextContent('AAPL — Apple Inc');
    expect(result).toHaveTextContent('+ Ajouter');
  });

  it('a search with no match says no product is available for it', async () => {
    const user = setup();
    await searchTicker(user, 'ZZZZNOTFOUND');
    expect(screen.getByText('Aucun actif disponible pour "ZZZZNOTFOUND".')).toBeInTheDocument();
    expect(tickersPanel()!.querySelector('.adm-result')).toBeNull();
  });

  it.each([
    ['the API detail', 'Ticker already assigned', 'Ticker already assigned'],
    ['"Erreur" when the error has no detail', undefined, 'Erreur'],
  ])('a failed add shows %s in an alert and keeps the search', async (_case, detail, expected) => {
    vi.mocked(addTickerToPool).mockRejectedValueOnce(errorText(detail));
    const user = setup();
    await searchTicker(user, 'AAPL');
    await user.click(screen.getByText('+ Ajouter'));
    expect(addTickerToPool).toHaveBeenCalledWith(1, 'AAPL');
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Rechercher un actif')).toHaveValue('AAPL');
  });

  it('hovering a search result highlights it, leaving clears the highlight', async () => {
    const user = setup();
    await searchTicker(user, 'AAPL');
    const result = screen.getByText('+ Ajouter').closest('.adm-result') as HTMLElement;
    fireEvent.mouseEnter(result);
    expect(result.style.background).not.toBe('');
    fireEvent.mouseLeave(result);
    expect(result.style.background).toBe('');
  });
});

describe('AdminPage — account assignment', () => {
  const degiro = { id: 1, name: 'Degiro', currency: 'EUR', portfolio_ids: [1], color: null };
  const ibkr = { id: 2, name: 'IBKR', currency: 'USD', portfolio_ids: [], color: '#ff0000' };
  const accountLabel = (name: string) => screen.getByText(name).closest('label')!;

  it('shows "Aucun" + a "Configuration générale" button when there is no account, navigating to /config on click', async () => {
    const user = setup();
    expect(screen.getByText('Aucun')).toBeInTheDocument();
    await user.click(screen.getByText('Configuration générale'));
    expect(mockNavigate).toHaveBeenCalledWith('/config?from=1');
  });

  it('shows a loading indicator, no checkbox, while broker data is loading', () => {
    mockUseAllBrokers.mockReturnValue({ data: [], isLoading: true });
    setup();
    expect(screen.getByText('Chargement…')).toBeInTheDocument();
    expect(screen.queryByText('Aucun')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('renders one checkbox per account, checked when it is assigned to this portfolio', () => {
    mockUseAllBrokers.mockReturnValue(queryResult([degiro, ibkr]));
    setup();
    expect(within(accountLabel('Degiro')).getByRole('checkbox')).toBeChecked();
    expect(accountLabel('Degiro')).toHaveClass('adm-account-assigned');
    expect(within(accountLabel('Degiro')).getByText('EUR')).toBeInTheDocument();
    expect(within(accountLabel('IBKR')).getByRole('checkbox')).not.toBeChecked();
    expect(accountLabel('IBKR')).not.toHaveClass('adm-account-assigned');
    expect(within(accountLabel('IBKR')).getByText('USD')).toBeInTheDocument();
  });

  it.each([
    ['an assigned account removes the portfolio', degiro, []],
    ['an unassigned account adds the portfolio', ibkr, [1]],
  ])('clicking %s', async (_case, broker, expectedIds) => {
    mockUseAllBrokers.mockReturnValue(queryResult([broker]));
    const user = setup();
    await user.click(screen.getByRole('checkbox'));
    expect(updateBrokerPortfoliosAPI).toHaveBeenCalledWith(broker.id, expectedIds);
  });

  it('shows why an assignment change was refused, and clears it on the next success', async () => {
    vi.mocked(updateBrokerPortfoliosAPI).mockRejectedValueOnce({ response: { data: { detail: {
      code: 'broker.account_has_cash', message: 'still holds cash',
      params: { balance: 12.5, currency: 'EUR' },
    } } } });
    mockUseAllBrokers.mockReturnValue(queryResult([degiro]));
    const user = setup();
    await user.click(screen.getByRole('checkbox'));
    expect(await screen.findByRole('alert')).toHaveTextContent('12.5 EUR');
    await user.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('disables the account\'s checkbox while its assignment is saving', async () => {
    let resolve!: () => void;
    vi.mocked(updateBrokerPortfoliosAPI).mockReturnValueOnce(new Promise(r => { resolve = () => r({} as any); }));
    mockUseAllBrokers.mockReturnValue(queryResult([degiro]));
    const user = setup();
    await user.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(accountLabel('Degiro')).toHaveClass('adm-account-saving');
    resolve();
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
  });
  it('a failed assignment shows the API error and re-enables the checkbox', async () => {
    vi.mocked(updateBrokerPortfoliosAPI).mockRejectedValueOnce(errorText('Account still holds cash'));
    mockUseAllBrokers.mockReturnValue(queryResult([degiro]));
    const user = setup();
    await user.click(screen.getByRole('checkbox'));
    expect(await screen.findByText('Account still holds cash')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeEnabled();
  });
});
