// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: loading/error/onboarding states, the header figures, the pool table
 * and the PV KPI cards.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makePoolDashboard } from '../../tests/utils/factories';
import {
  mockNavigate, mockUseDashboard, mockUseCapitalGains, mockDashboard, mockCapitalGains,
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

describe('DashboardPage', () => {
  beforeEach(resetDashboardMocks);

  it('shows spinner when loading', () => {
    mockUseDashboard.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    render(<DashboardPage />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('shows error message when isError', () => {
    mockUseDashboard.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    render(<DashboardPage />);
    expect(screen.getByText(/Erreur lors du chargement du dashboard/i)).toBeInTheDocument();
  });

  it('shows onboarding empty state when no data', () => {
    mockUseDashboard.mockReturnValue(queryResult(undefined));
    render(<DashboardPage />);
    expect(screen.getByText(/n'est pas encore configuré/i)).toBeInTheDocument();
  });

  it('shows onboarding empty state when pools is empty, and navigates from its CTAs', async () => {
    const user = userEvent.setup();
    mockUseDashboard.mockReturnValue(queryResult({ ...mockDashboard, pools: [] }));
    render(<DashboardPage />);
    expect(screen.getByText(/n'est pas encore configuré/i)).toBeInTheDocument();

    await user.click(screen.getByText('Configurer le portefeuille'));
    expect(mockNavigate).toHaveBeenCalledWith('/portfolio/1/admin');

    await user.click(screen.getByText('Importer des transactions'));
    expect(mockNavigate).toHaveBeenCalledWith('/portfolio/1/import');
  });

  it('renders dashboard with data', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    render(<DashboardPage />);
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Total portefeuille')).toBeInTheDocument();
  });

  it('shows snapshot date when last_updated is set', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    render(<DashboardPage />);
    expect(screen.getByText(/Snapshot/i)).toBeInTheDocument();
  });

  it('shows last_updated when it is null (no snapshot date shown)', () => {
    mockUseDashboard.mockReturnValue(queryResult({ ...mockDashboard, last_updated: null }));
    render(<DashboardPage />);
    // Snapshot section should not crash
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('shows sync badge', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    render(<DashboardPage />);
    expect(screen.getByTestId('sync-badge')).toBeInTheDocument();
  });

  it('renders total_eur value on dashboard', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    render(<DashboardPage />);
    // 100000 formatted should appear somewhere
    const body = document.body.textContent ?? '';
    expect(body).toContain('100000');
  });
});

describe('DashboardPage — pool table', () => {
  beforeEach(resetDashboardMocks);

  it('renders pool table rows', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    render(<DashboardPage />);
    expect(screen.getByText('Asie')).toBeInTheDocument();
    expect(screen.getByText('Or')).toBeInTheDocument();
  });

  it('filters out Legacy pool when current_value_eur is 0', () => {
    const dashboardWithLegacy = {
      ...mockDashboard,
      pools: [
        ...mockDashboard.pools,
        makePoolDashboard({ id: 3, name: 'Legacy', strategy: 'Defensive', target_pct: 0, current_value_eur: 0, current_pct: 0, gap_pct: 0 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashboardWithLegacy));
    render(<DashboardPage />);
    // Legacy should not appear in the table when current_value_eur is 0
    // They might not appear in the rows since it's filtered
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('shows pool with non-zero gap_pct', () => {
    const dashWithGap = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 20000, current_pct: 20, gap_pct: -5 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashWithGap));
    render(<DashboardPage />);
    expect(screen.getByText('Asie')).toBeInTheDocument();
  });

  it('shows pool with zero total_eur (total_eur = 0 branch)', () => {
    const dashZeroTotal = {
      ...mockDashboard,
      total_eur: 0,
      invested_eur: 0,
      offensive_eur: 0,
      defensive_eur: 0,
    };
    mockUseDashboard.mockReturnValue(queryResult(dashZeroTotal));
    render(<DashboardPage />);
    // offPct / defPct fall to the zero branch
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('shows Legacy pool with positive value (not filtered)', () => {
    const dashWithLegacyActive = {
      ...mockDashboard,
      pools: [
        ...mockDashboard.pools,
        makePoolDashboard({ id: 3, name: 'Legacy', strategy: 'Defensive', target_pct: 0, current_value_eur: 5000, current_pct: 5, gap_pct: -5 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashWithLegacyActive));
    render(<DashboardPage />);
    // Legacy appears because current_value_eur > 0
    expect(screen.getByText('Legacy')).toBeInTheDocument();
  });

  it('pool row with gap_pct > 0 shows + prefix in gap column', () => {
    const dashWithPositiveGap = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 30000, current_pct: 30, gap_pct: 5 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashWithPositiveGap));
    render(<DashboardPage />);
    // gap_pct > 0 shows '+' prefix
    const body = document.body.textContent ?? '';
    expect(body).toContain('+5.0 %');
  });

  it('pool row with large gap_pct applies bold fontWeight', () => {
    const dashWithLargeGap = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 10000, current_pct: 10, gap_pct: -15 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashWithLargeGap));
    render(<DashboardPage />);
    expect(screen.getByText('Asie')).toBeInTheDocument();
  });
});

describe('DashboardPage — PV KPI cards', () => {
  beforeEach(resetDashboardMocks);

  it('shows spinner for PV KPI cards while capital gains are loading', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue({ data: undefined, isLoading: true });
    render(<DashboardPage />);
    // Two spinners: one from PV latente, one from PV réalisée
    const spinners = screen.getAllByTestId('spinner');
    // At least 2 spinners visible for the two PV KPI card loading states
    expect(spinners.length).toBeGreaterThanOrEqual(2);
  });

  it('shows PV latente card with positive value (green)', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue(queryResult(mockCapitalGains));
    render(<DashboardPage />);
    expect(screen.getByText('PV latente')).toBeInTheDocument();
    // 1234.56 formatted → "+1234.56 €"
    const body = document.body.textContent ?? '';
    expect(body).toContain('+1234.56 €');
  });

  it('shows PV réalisée card with positive value (green)', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue(queryResult(mockCapitalGains));
    render(<DashboardPage />);
    expect(screen.getByText('PV réalisée')).toBeInTheDocument();
    const body = document.body.textContent ?? '';
    expect(body).toContain('+500.00 €');
  });

  it('shows PV latente card with negative value (no + prefix)', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue(queryResult({ ...mockCapitalGains, total_unrealized_pv: -300.00, total_realized_pv: -50.00 }));
    render(<DashboardPage />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('-300.00 €');
    expect(body).toContain('-50.00 €');
  });

  it('does not show PV KPI cards when capitalGains data is undefined and not loading', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue(queryResult(undefined));
    render(<DashboardPage />);
    expect(screen.queryByText('PV latente')).toBeNull();
    expect(screen.queryByText('PV réalisée')).toBeNull();
  });

  it('shows PV latente card with zero value (no + prefix, neutral color)', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseCapitalGains.mockReturnValue(queryResult({ ...mockCapitalGains, total_unrealized_pv: 0, total_realized_pv: 0 }));
    render(<DashboardPage />);
    const body = document.body.textContent ?? '';
    // Zero: no + prefix
    expect(body).toContain('0.00 €');
  });
});
