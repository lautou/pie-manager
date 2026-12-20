// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * AdminPage: adding a ticker to the edited pool from the search results, and removing one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct } from '../../tests/utils/factories';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
  useNavigate: () => vi.fn(),
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

const mockUsePools = vi.fn();
const mockUsePoolProducts = vi.fn();
const mockUseProducts = vi.fn();
const mockRefetchProducts = vi.fn();

vi.mock('../api/queries', async () => (await import('../../tests/utils/queries-mock')).withMutationHooks({
  usePools: (...args: any[]) => mockUsePools(...args),
  usePoolProducts: (...args: any[]) => mockUsePoolProducts(...args),
  useProducts: (...args: any[]) => mockUseProducts(...args),
  useAllBrokers: () => queryResult([]),
  addTickerToPool: vi.fn().mockResolvedValue(undefined),
  removeTickerFromPool: vi.fn().mockResolvedValue(undefined),
}));

const mockPool = { id: 1, portfolio_id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, is_active: true, product_count: 0 };

import { addTickerToPool, removeTickerFromPool } from '../api/queries';
import AdminPage from './AdminPage';

const selectAsieAndSearch = async (user: ReturnType<typeof userEvent.setup>) => {
  const poolRow = screen.getByText('Asie').closest('tr')!;
  await user.click(within(poolRow).getByRole('button', { name: '✏️' }));
  await user.type(screen.getByPlaceholderText('Rechercher un actif'), 'AAPL');
  return screen.getByText('+ Ajouter').closest('.adm-result') as HTMLElement;
};

describe('AdminPage — adding and removing pool tickers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePools.mockReturnValue({ data: [mockPool], refetch: vi.fn() });
    mockUsePoolProducts.mockReturnValue({ data: [], refetch: mockRefetchProducts });
    mockUseProducts.mockReturnValue({
      data: [makeProduct({ ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', currency: 'USD' })],
    });
  });

  it('clicking a search result adds its ticker to the pool, refetches the pool tickers and clears the search', async () => {
    const user = userEvent.setup({ delay: null });
    render(<AdminPage />);
    const result = await selectAsieAndSearch(user);
    await user.click(result);
    expect(addTickerToPool).toHaveBeenCalledWith(1, 'AAPL');
    await waitFor(() => expect(mockRefetchProducts).toHaveBeenCalled());
    expect(screen.getByPlaceholderText('Rechercher un actif')).toHaveValue('');
    expect(screen.queryByText('+ Ajouter')).toBeNull();
  }, 10000);

  async function removeFirstTicker() {
    mockUsePoolProducts.mockReturnValue({ data: [{ pool_id: 1, ticker: 'AAPL' }], refetch: mockRefetchProducts });
    const user = userEvent.setup({ delay: null });
    render(<AdminPage />);
    await user.click(within(screen.getByText('Asie').closest('tr')!).getByRole('button', { name: '✏️' }));
    await user.click(screen.getByRole('button', { name: '×' }));
  }

  it('removing a ticker sends the pool and the ticker, then refetches the pool tickers', async () => {
    await removeFirstTicker();
    expect(removeTickerFromPool).toHaveBeenCalledWith(1, 'AAPL');
    await waitFor(() => expect(mockRefetchProducts).toHaveBeenCalled());
  }, 10000);

  it('a failed ticker removal shows the API error instead of an unhandled rejection', async () => {
    vi.mocked(removeTickerFromPool).mockRejectedValueOnce({ response: { data: { detail: 'Pool locked' } } });
    await removeFirstTicker();
    expect(await screen.findByText('Pool locked')).toBeInTheDocument();
    expect(mockRefetchProducts).not.toHaveBeenCalled();
  }, 10000);
});
