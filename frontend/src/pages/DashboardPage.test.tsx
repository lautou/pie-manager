// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: loading/error/onboarding states, the header figures, the pool table
 * and the PV KPI cards.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { ui } from '../theme/uiColors';
import { queryResult } from '../../tests/utils/queries-mock';
import { makePoolDashboard } from '../../tests/utils/factories';
import {
  mockNavigate, mockUseDashboard, mockUseCapitalGains, mockDashboard, mockCapitalGains,
  resetDashboardMocks, poolRow,
} from '../../tests/utils/dashboard-page-mocks';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/dashboard-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/dashboard-page-mocks')).tableMockWithStyles());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/dashboard-page-mocks')).chartsMock());
vi.mock('recharts', async () => (await import('../../tests/utils/dashboard-page-mocks')).rechartsMock());
vi.mock('../components/SyncBadge', async () => (await import('../../tests/utils/dashboard-page-mocks')).syncBadgeMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/dashboard-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/dashboard-page-mocks')).queriesMock());

import DashboardPage from './DashboardPage';

/** The KPI card titled `label`. */
const kpiCard = (label: string) => screen.getByText(label).parentElement as HTMLElement;

/** Renders the dashboard with `mockDashboard` overridden by `overrides`. */
function renderDashboard(overrides: Record<string, unknown> = {}) {
  mockUseDashboard.mockReturnValue(queryResult({ ...mockDashboard, ...overrides }));
  render(<DashboardPage />);
}

/** The gap cell (last cell) of the pool table row of `poolName`. */
const gapCell = (poolName: string) => {
  const cells = within(poolRow(poolName)).getAllByRole('cell');
  return cells[cells.length - 1];
};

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

  it('shows the total, offensive, defensive and cash KPI cards, strategy shares relative to invested assets', () => {
    renderDashboard();
    expect(within(kpiCard('Total portefeuille')).getByText('100000.00 €')).toBeInTheDocument();
    // 50000 / 99000 invested = 50.5 %
    expect(kpiCard('Offensif')).toHaveTextContent('50000.00 €50.5 %');
    expect(kpiCard('Défensif')).toHaveTextContent('50000.00 €50.5 %');
    expect(within(kpiCard('Liquidités disponibles')).getByText('1000.00 €')).toBeInTheDocument();
  });

  it('shows a dash for the strategy shares when nothing is invested', () => {
    renderDashboard({ total_eur: 0, invested_eur: 0, offensive_eur: 0, defensive_eur: 0 });
    expect(kpiCard('Offensif')).toHaveTextContent('0.00 €–');
    expect(kpiCard('Défensif')).toHaveTextContent('0.00 €–');
  });

  it('shows the snapshot date when last_updated is set', () => {
    renderDashboard();
    expect(screen.getByText('Snapshot : 01/01/2024')).toBeInTheDocument();
  });

  it('shows no snapshot date when last_updated is null', () => {
    renderDashboard({ last_updated: null });
    expect(screen.queryByText(/Snapshot :/)).toBeNull();
  });

  it('shows sync badge', () => {
    renderDashboard();
    expect(screen.getByTestId('sync-badge')).toBeInTheDocument();
  });
});

describe('DashboardPage — pool table', () => {
  beforeEach(resetDashboardMocks);

  it('lists each pool with its strategy, value, current and target share and gap', () => {
    renderDashboard();
    const cells = within(poolRow('Asie')).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(['Asie', 'Offensive', '25000.00 €', '25.0 %', '25.0 %', '0.0 %']);
    expect(poolRow('Or')).toBeInTheDocument();
  });

  it.each([
    ['hides a Legacy pool worth nothing', 0, false],
    ['shows a Legacy pool that still holds value', 5000, true],
  ])('%s', (_name, value, shown) => {
    renderDashboard({
      pools: [
        ...mockDashboard.pools,
        makePoolDashboard({ id: 3, name: 'Legacy', strategy: 'Defensive', target_pct: 0, current_value_eur: value, current_pct: 5, gap_pct: -5 }),
      ],
    });
    expect(screen.queryByText('Legacy') !== null).toBe(shown);
    expect(poolRow('Asie')).toBeInTheDocument();
  });

  it.each([
    ['a small gap is neutral and not bold', -2, '-2.0 %', 'inherit', 'normal'],
    ['a positive gap shows a + prefix in the success colour', 5, '+5.0 %', ui.text.success, 'normal'],
    ['a large negative gap is bold in the danger colour', -15, '-15.0 %', ui.text.danger, 'bold'],
  ])('pool gap column: %s', (_name, gap, text, color, weight) => {
    renderDashboard({
      pools: [makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 20000, current_pct: 20, gap_pct: gap })],
    });
    const cell = gapCell('Asie');
    expect(cell).toHaveTextContent(text);
    expect(cell.style.color).toBe(color);
    expect(cell.style.fontWeight).toBe(weight);
  });
});

describe('DashboardPage — PV KPI cards', () => {
  beforeEach(resetDashboardMocks);

  it('shows a spinner in both PV KPI cards while capital gains are loading', () => {
    mockUseCapitalGains.mockReturnValue({ data: undefined, isLoading: true });
    renderDashboard();
    expect(within(kpiCard('PV latente')).getByTestId('spinner')).toBeInTheDocument();
    expect(within(kpiCard('PV réalisée')).getByTestId('spinner')).toBeInTheDocument();
  });

  it.each([
    ['positive values with a + prefix in the success colour', 1234.56, 500, '+1234.56 €', '+500.00 €', ui.text.success],
    ['negative values without a prefix in the danger colour', -300, -50, '-300.00 €', '-50.00 €', ui.text.danger],
    ['zero values without a prefix in the neutral colour', 0, 0, '0.00 €', '0.00 €', ui.text.subtle],
  ])('shows the PV KPI cards with %s', (_name, unrealized, realized, unrealizedText, realizedText, color) => {
    mockUseCapitalGains.mockReturnValue(queryResult({ ...mockCapitalGains, total_unrealized_pv: unrealized, total_realized_pv: realized }));
    renderDashboard();
    const unrealizedValue = within(kpiCard('PV latente')).getByText(unrealizedText);
    const realizedValue = within(kpiCard('PV réalisée')).getByText(realizedText);
    expect(unrealizedValue.style.color).toBe(color);
    expect(realizedValue.style.color).toBe(color);
  });

  it('does not show PV KPI cards when capitalGains data is undefined and not loading', () => {
    mockUseCapitalGains.mockReturnValue(queryResult(undefined));
    renderDashboard();
    expect(screen.queryByText('PV latente')).toBeNull();
    expect(screen.queryByText('PV réalisée')).toBeNull();
  });
});
