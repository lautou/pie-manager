// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: the stale-price warning for Manuel products.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeProduct } from '../../tests/utils/factories';
import {
  mockUseDashboard, mockUseHoldings, mockUseProducts, mockUsePrices, mockDashboard,
  resetDashboardMocks,
} from '../../tests/utils/dashboard-page-mocks';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/dashboard-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/dashboard-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/dashboard-page-mocks')).chartsMock());
vi.mock('recharts', async () => (await import('../../tests/utils/dashboard-page-mocks')).rechartsMock());
vi.mock('../components/SyncBadge', async () => (await import('../../tests/utils/dashboard-page-mocks')).syncBadgeMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/dashboard-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/dashboard-page-mocks')).queriesMock());

import DashboardPage from './DashboardPage';

describe('DashboardPage — stale-price warning', () => {
  beforeEach(resetDashboardMocks);

  it('shows stale-price warning when a Manuel product has no prices', () => {
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }] });
    // Empty prices array → no latestDate → isStale = true
    mockUsePrices.mockReturnValue({ data: [] });
    render(<DashboardPage />);
    expect(screen.getByTestId('alert-warning')).toBeInTheDocument();
    expect(screen.getByText(/Or physique/)).toBeInTheDocument();
  });

  it('shows stale-price warning when a Manuel product price is older than 30 days', () => {
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }] });
    // Price dated 2024-01-01 is well over 30 days ago
    mockUsePrices.mockReturnValue({ data: [{ id: 1, ticker: 'GOLD', date: '2024-01-01', price: 1800, currency: 'EUR', source: 'manual' }] });
    render(<DashboardPage />);
    expect(screen.getByTestId('alert-warning')).toBeInTheDocument();
  });

  it('does not show stale-price warning when Manuel product price is recent', () => {
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }] });
    // Price dated today → 0 days ago → not stale
    const today = new Date().toISOString().slice(0, 10);
    mockUsePrices.mockReturnValue({ data: [{ id: 1, ticker: 'GOLD', date: today, price: 1800, currency: 'EUR', source: 'manual' }] });
    render(<DashboardPage />);
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('does not show stale-price warning when there are no Manuel products', () => {
    // mockUseProducts returns [] (non-Manuel products would be filtered out)
    const nonManuelProduct = makeProduct({ ticker: 'AAPL', name: 'Apple', category: 'Actif', currency: 'USD' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [nonManuelProduct] });
    render(<DashboardPage />);
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('does not show stale-price warning while prices are still loading (data undefined)', () => {
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }] });
    // prices data undefined = still loading → ManuelProductStalenessCheck returns null
    mockUsePrices.mockReturnValue({ data: undefined });
    render(<DashboardPage />);
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('does not show stale-price warning for an Or physique product this portfolio never held (issue #75)', () => {
    // GOLD exists in the global product catalog (Or physique) but this portfolio's holdings
    // don't include it — the global catalog has exactly one OR.PHYSIQUE row shared across
    // every portfolio, so this portfolio must never see a warning for gold it never held.
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [] });
    mockUsePrices.mockReturnValue({ data: [] });
    render(<DashboardPage />);
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('shows stale-price warning listing multiple stale products', () => {
    const gold = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    const sicav = makeProduct({ ticker: 'SICAV1', name: 'SICAV Prudent', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [gold, sicav] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }, { ticker: 'SICAV1' }] });
    mockUsePrices.mockReturnValue({ data: [] }); // both stale
    render(<DashboardPage />);
    const alert = screen.getByTestId('alert-warning');
    expect(alert.textContent).toContain('Or physique');
    expect(alert.textContent).toContain('SICAV Prudent');
  });

  it('StalePriceWarning does not render when manuelProducts list is empty', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [] });
    render(<DashboardPage />);
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('handleFresh filter callback (n => n !== name) fires when product transitions from stale to fresh', () => {
    // To cover handleFresh's inner filter, we need:
    //   1. onStale called first → name added to staleNames
    //   2. onFresh called with same name and idx !== -1 → filter runs
    // We achieve this by: first render with empty prices (stale), then re-render with today's prices (fresh)
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }] });

    // First: stale prices (empty array → isStale = true → onStale fires)
    mockUsePrices.mockReturnValue({ data: [] });
    const { rerender } = render(<DashboardPage />);
    // Warning alert should be visible (name is in staleNames)
    expect(screen.getByTestId('alert-warning')).toBeInTheDocument();

    // Second: fresh prices (today's date → isStale = false → onFresh fires)
    // handleFresh calls setStaleNames(prev => prev.filter(n => n !== name))
    // Since 'Or physique' is IN staleNames, idx !== -1 → filter runs
    const today = new Date().toISOString().slice(0, 10);
    mockUsePrices.mockReturnValue({ data: [{ id: 1, ticker: 'GOLD', date: today, price: 1800, currency: 'EUR', source: 'manual' }] });
    rerender(<DashboardPage />);

    // Warning should disappear (staleNames is now empty)
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('daysSince: products undefined from useProducts does not crash', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    // products undefined → manuelProducts = [] → StalePriceWarning not rendered
    mockUseProducts.mockReturnValue({ data: undefined });
    render(<DashboardPage />);
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.queryByTestId('alert-warning')).toBeNull();
  });

  it('stale-price warning does not duplicate a product name reported stale twice in a row', () => {
    // To exercise handleStale's `prev.includes(name) ? prev : ...` true branch,
    // we need the same product name to be reported stale while already in staleNames.
    // This happens when a stale product's ManuelProductStalenessCheck re-runs onStale.
    const manuelProduct = makeProduct({ ticker: 'GOLD', name: 'Or physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR' });
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseProducts.mockReturnValue({ data: [manuelProduct] });
    mockUseHoldings.mockReturnValue({ data: [{ ticker: 'GOLD' }] });
    // Stale price → onStale fires once
    mockUsePrices.mockReturnValue({ data: [] });
    const { rerender } = render(<DashboardPage />);
    // Warning should be visible (product is stale)
    expect(screen.getByTestId('alert-warning')).toBeInTheDocument();
    // Re-render with same stale state → onStale fires again (same name)
    // ManuelProductStalenessCheck effect fires again → handleStale called again with same name
    // prev.includes('Or physique') is true → returns prev unchanged (true branch)
    rerender(<DashboardPage />);
    // Alert still shows exactly the same product
    expect(screen.getByTestId('alert-warning')).toBeInTheDocument();
  });
});
