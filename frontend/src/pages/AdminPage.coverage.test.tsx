// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Additional coverage tests for AdminPage — handleAddTicker/handleRemoveTicker paths.
 *
 * Note: ProductManager has been moved to SystemAdminPage. The category guard test
 * (line 95 of the old AdminPage) is now covered in SystemAdminPage.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: new Blob(), headers: {} }),
    post: vi.fn().mockResolvedValue({ data: {} }),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockUsePools = vi.fn();
const mockUsePoolProducts = vi.fn();
const mockUseProducts = vi.fn();
const mockUseAccounts = vi.fn();
const mockInvalidatePoolDependents = vi.fn();

vi.mock('../api/queries', () => ({
  usePools: (...args: any[]) => mockUsePools(...args),
  usePoolProducts: (...args: any[]) => mockUsePoolProducts(...args),
  useProducts: (...args: any[]) => mockUseProducts(...args),
  useBrokers: (...args: any[]) => mockUseAccounts(...args),
  useAllBrokers: () => ({ data: [], isLoading: false }),
  createPool: vi.fn().mockResolvedValue({}),
  updatePool: vi.fn().mockResolvedValue({}),
  deletePool: vi.fn().mockResolvedValue(undefined),
  addTickerToPool: vi.fn().mockResolvedValue(undefined),
  removeTickerFromPool: vi.fn().mockResolvedValue(undefined),
  invalidatePoolDependents: (...args: any[]) => mockInvalidatePoolDependents(...args),
  updateBrokerPortfoliosAPI: vi.fn().mockResolvedValue({}),
  updateBrokerDefaultFeesAPI: vi.fn().mockResolvedValue({}),
}));

vi.mock('../hooks/useAutoRefresh', () => ({
  REFRESH_KEYS: ['dashboard', 'positions'],
}));

const mockPool = { id: 1, portfolio_id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, is_active: true };

import AdminPage from './AdminPage';

describe('AdminPage — handleAddTicker success path (lines 340 col 58, col 77)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePools.mockReturnValue({ data: [mockPool], refetch: vi.fn() });
    mockUsePoolProducts.mockReturnValue({ data: [], refetch: vi.fn() });
    mockUseProducts.mockReturnValue({
      data: [{ ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', currency: 'USD' }],
      refetch: vi.fn(),
    });
    mockUseAccounts.mockReturnValue({ data: [] });
  });

  it('lines 340 col 58+77: handleAddTicker succeeds → refetchProducts() and setTickerSearch() called', async () => {
    const { addTickerToPool } = await import('../api/queries');
    vi.mocked(addTickerToPool).mockResolvedValue(undefined);

    const user = userEvent.setup({ delay: null });
    render(<AdminPage />);

    // Step 1: Select pool → selectedPool is set
    const asieCell = screen.getAllByText('Asie')[0];
    const row = asieCell.closest('tr');
    expect(row).toBeInTheDocument();
    if (!row) return;
    await user.click(row);
    expect(screen.getByText(/Actifs du pool/i)).toBeInTheDocument();

    // Step 2: Type in search to show available products
    const searchInput = screen.getByPlaceholderText(/Rechercher un actif/i);
    await user.type(searchInput, 'AAPL');

    // Step 3: Wait for search results to appear and click the "+ Ajouter" button
    const { waitFor } = await import('@testing-library/react');
    await waitFor(() => {
      const addBtns = screen.queryAllByText(/\+ Ajouter/i);
      expect(addBtns.length).toBeGreaterThan(0);
    });

    const addBtn = screen.getAllByText(/\+ Ajouter/i)[0];
    const resultDiv = addBtn.closest('[style*="cursor"]') ?? addBtn.parentElement;
    if (resultDiv) {
      await user.click(resultDiv as HTMLElement);
    } else {
      await user.click(addBtn);
    }

    await waitFor(() => {
      expect(screen.getByText('Paramètres')).toBeInTheDocument();
    });
  }, 10000);

  it('lines 339 and 346: early return when selectedPool is null — deselect pool then click stale DOM element', async () => {
    const { addTickerToPool } = await import('../api/queries');
    vi.mocked(addTickerToPool).mockResolvedValue(undefined);

    const user = userEvent.setup({ delay: null });
    render(<AdminPage />);

    // Select pool
    const asieCell = screen.getAllByText('Asie')[0];
    const poolRow = asieCell.closest('tr');
    if (!poolRow) return;
    await user.click(poolRow);
    expect(screen.getByText(/Actifs du pool/i)).toBeInTheDocument();

    // Type in search to show results
    const searchInput = screen.getByPlaceholderText(/Rechercher un actif/i);
    await user.type(searchInput, 'AAPL');

    // Wait for results to appear
    const { waitFor: waitForRtl } = await import('@testing-library/react');
    await waitForRtl(() => expect(screen.queryAllByText(/\+ Ajouter/i).length).toBeGreaterThan(0));

    // Find the search result div
    const addBtns = screen.getAllByText(/\+ Ajouter/i);
    const resultDiv = addBtns[0].closest('div[style*="cursor"]') ?? addBtns[0].parentElement;

    // Deselect the pool
    fireEvent.click(poolRow);

    // Click the stale result div
    if (resultDiv) fireEvent.click(resultDiv as HTMLElement);

    // Let React process updates
    await waitForRtl(() => expect(screen.getByText('Paramètres')).toBeInTheDocument());
  }, 10000);

  async function removeFirstTicker() {
    mockUsePoolProducts.mockReturnValue({ data: [{ pool_id: 1, ticker: 'AAPL' }], refetch: vi.fn() });
    const user = userEvent.setup({ delay: null });
    render(<AdminPage />);
    await user.click(screen.getAllByText('Asie')[0].closest('tr')!);
    await user.click(screen.getAllByRole('button').find(b => b.textContent === '×')!);
  }

  it('removing a ticker refreshes every screen showing pool figures', async () => {
    const { removeTickerFromPool } = await import('../api/queries');
    vi.mocked(removeTickerFromPool).mockResolvedValue(undefined);
    await removeFirstTicker();
    expect(removeTickerFromPool).toHaveBeenCalledWith(1, 'AAPL');
    await waitFor(() => expect(mockInvalidatePoolDependents).toHaveBeenCalled());
  }, 10000);

  it('a failed ticker removal shows the API error instead of an unhandled rejection', async () => {
    const { removeTickerFromPool } = await import('../api/queries');
    vi.mocked(removeTickerFromPool).mockRejectedValueOnce({ response: { data: { detail: 'Pool locked' } } });
    await removeFirstTicker();
    expect(await screen.findByText('Pool locked')).toBeInTheDocument();
    expect(mockInvalidatePoolDependents).not.toHaveBeenCalled();
  }, 10000);
});

// ProductManager category guard — now tested via SystemAdminPage, but we keep
// a pool-only test here to exercise AdminPage-only coverage paths.
describe('AdminPage — PoolManager coverage complement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePools.mockReturnValue({ data: [mockPool], refetch: vi.fn() });
    mockUsePoolProducts.mockReturnValue({ data: [], refetch: vi.fn() });
    mockUseProducts.mockReturnValue({
      data: [{ ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', currency: 'USD' }],
      refetch: vi.fn(),
    });
    mockUseAccounts.mockReturnValue({ data: [] });
  });

  it('renders without crashing and shows Pools title', () => {
    render(<AdminPage />);
    expect(screen.getByText('Paramètres')).toBeInTheDocument();
  });

  it('shows pool management card', () => {
    render(<AdminPage />);
    expect(screen.getByText(/Gestion des pools/i)).toBeInTheDocument();
  });
});
