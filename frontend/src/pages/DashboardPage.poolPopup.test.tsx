// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: the pool popup, opened from a pool table row or a donut segment.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding, makePoolDashboard } from '../../tests/utils/factories';
import {
  mockUseDashboard, mockUseHoldings, mockDashboard, mockPositions, resetDashboardMocks,
  openPoolPopup, poolRow, donutMutationResults,
} from '../../tests/utils/dashboard-page-mocks';
import { ui } from '../theme/uiColors';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/dashboard-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/dashboard-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/dashboard-page-mocks')).chartsMock());
vi.mock('recharts', async () => (await import('../../tests/utils/dashboard-page-mocks')).rechartsMock());
vi.mock('../components/SyncBadge', async () => (await import('../../tests/utils/dashboard-page-mocks')).syncBadgeMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/dashboard-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>(), { showCurrency: true }));
vi.mock('../api/queries', async () => (await import('../../tests/utils/dashboard-page-mocks')).queriesMock());

import DashboardPage from './DashboardPage';

/** Renders the dashboard with `holdings`, and `pools` instead of the default two when given. */
function renderDashboard(holdings: unknown, pools?: ReturnType<typeof makePoolDashboard>[]) {
  mockUseDashboard.mockReturnValue(queryResult(pools ? { ...mockDashboard, pools } : mockDashboard));
  mockUseHoldings.mockReturnValue({ data: holdings });
  const user = userEvent.setup({ delay: null });
  const view = render(<DashboardPage />);
  return { user, ...view };
}

/** An Asie holding with no last price date, overridable. */
const asieHolding = (overrides: Record<string, unknown>) =>
  makeHolding({ product_name: 'Product', pool_id: 1, pool_name: 'Asie', quantity: 1, last_price: 100, value_eur: 100, currency: 'USD', last_price_date: null, ...overrides });

/** The ticker cells of the popup's positions table, in display order. */
const popupTickers = (modal: HTMLElement) =>
  within(within(modal).getByRole('table')).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);

describe('DashboardPage — pool popup', () => {
  beforeEach(resetDashboardMocks);

  it('clicking a pool row opens its popup titled with the pool, its strategy and value', async () => {
    const { user } = renderDashboard(mockPositions);
    const modal = await openPoolPopup(user, 'Asie');
    expect(within(modal).getByTestId('modal-title')).toHaveTextContent('Pool Asie — Offensive — 25000.00 €');
  });

  it('modal can be closed', async () => {
    const { user } = renderDashboard([]);
    const modal = await openPoolPopup(user, 'Asie');
    await user.click(within(modal).getByTestId('modal-close'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('shows no position message in modal when pool has no positions', async () => {
    const { user } = renderDashboard([]);
    const modal = await openPoolPopup(user, 'Asie');
    expect(within(modal).getByText(/Aucune position dans ce pool/i)).toBeInTheDocument();
  });

  it('a pool popup opened before the holdings load shows no position', async () => {
    const { user } = renderDashboard(undefined);
    const modal = await openPoolPopup(user, 'Asie');
    expect(within(modal).getByText(/Aucune position dans ce pool/i)).toBeInTheDocument();
  });

  it('an open pool popup drops its pool details once a refetch no longer returns that pool', async () => {
    const { user, rerender } = renderDashboard(mockPositions);
    const modal = await openPoolPopup(user, 'Asie');
    expect(within(modal).getByText(/^Pool Asie — Offensive — /)).toBeInTheDocument();

    mockUseDashboard.mockReturnValue(queryResult({ ...mockDashboard, pools: [mockDashboard.pools[1]] }));
    rerender(<DashboardPage />);
    const refreshed = screen.getByTestId('modal');
    expect(within(refreshed).getByText('Pool Asie')).toBeInTheDocument();
    expect(within(refreshed).queryByText(/Cible/)).not.toBeInTheDocument();
  });

  it('lists each position with its product, price, value and share of the pool, and the pool target/current/gap', async () => {
    const { user } = renderDashboard([
      asieHolding({ ticker: 'AAPL', product_name: 'Apple', quantity: 10, last_price: 150, value_eur: 1500 }),
      asieHolding({ ticker: 'MSFT', product_name: 'Microsoft', quantity: 5, last_price: 300, value_eur: 500 }),
    ], [makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 6 })]);

    const modal = await openPoolPopup(user, 'Asie');
    const aaplRow = within(modal).getByText('AAPL').closest('tr') as HTMLElement;
    const cells = within(aaplRow).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(['AAPL', 'Apple', '10', '150 USD', '1500.00 €', '75.0 %']);

    const summary = modal.querySelector('.dash-pool-summary') as HTMLElement;
    expect(summary).toHaveTextContent('Cible : 25.0 %');
    expect(summary).toHaveTextContent('Actuel : 25.0 %');
    const gap = within(summary).getByText('+6.0 %');
    expect(gap.style.color).toBe(ui.text.success);
  });

  it('shows a large negative pool gap in the danger colour', async () => {
    const { user } = renderDashboard(
      [asieHolding({ ticker: 'AAPL', value_eur: 5000 })],
      [makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 5000, current_pct: 10, gap_pct: -15 })],
    );
    const modal = await openPoolPopup(user, 'Asie');
    expect(within(modal).getByText('-15.0 %').style.color).toBe(ui.text.danger);
  });

  it.each([
    ['an empty', ''],
    ['a null', null],
  ])('prices a position with %s currency in EUR', async (_label, currency) => {
    const { user } = renderDashboard([asieHolding({ ticker: 'GOLD', last_price: 2000, value_eur: 2000, currency })]);
    const modal = await openPoolPopup(user, 'Asie');
    expect(within(modal).getByText('2000 EUR')).toBeInTheDocument();
  });

  it('shows the last price date under the price only when the position has one', async () => {
    const { user } = renderDashboard([
      asieHolding({ ticker: 'BTC', value_eur: 20000, last_price_date: null }),
      asieHolding({ ticker: 'ETH', value_eur: 10000, last_price_date: '2024-03-01' }),
    ]);
    const modal = await openPoolPopup(user, 'Asie');
    const dates = Array.from(modal.querySelectorAll('.dash-price-date')).map((d) => d.textContent);
    expect(dates).toEqual(['2024-03-01']);
    expect(within(within(modal).getByText('ETH').closest('tr') as HTMLElement).getByText('2024-03-01')).toBeInTheDocument();
  });

  it('lists the positions by value, largest first', async () => {
    const { user } = renderDashboard([
      asieHolding({ ticker: 'AAPL', value_eur: 1500 }),
      asieHolding({ ticker: 'MSFT', value_eur: 1000 }),
      asieHolding({ ticker: 'GOOG', value_eur: 4000 }),
    ]);
    const modal = await openPoolPopup(user, 'Asie');
    expect(popupTickers(modal)).toEqual(['GOOG', 'AAPL', 'MSFT']);
  });

  it.each([
    [0, 'Pool Asie — Offensive — 25000.00 €'],
    [1, 'Pool Or — Defensive — 25000.00 €'],
  ])('clicking donut segment %i opens the popup of its pool', async (index, title) => {
    const { user } = renderDashboard([]);
    await user.click(screen.getByTestId(`donut-segment-${index}`));
    expect(screen.getByTestId('modal-title')).toHaveTextContent(title);
  });

  it('hovering a donut segment highlights it with a pointer cursor and leaving it clears the highlight', async () => {
    const { user } = renderDashboard([]);
    const segment = screen.getByTestId('donut-segment-0');
    await user.hover(segment);
    expect(donutMutationResults).toEqual([{ style: { cursor: 'pointer', opacity: 0.8 } }]);
    await user.unhover(segment);
    expect(donutMutationResults).toEqual([{ style: { cursor: 'pointer', opacity: 0.8 } }, {}]);
  });

  it('clicking a donut segment opens its pool, even when the pool name has parentheses', async () => {
    const { user } = renderDashboard([], [makePoolDashboard({
      id: 1, name: 'Actions (EU)', strategy: 'Offensive', current_value_eur: 25000, current_pct: 25,
    })]);
    await user.click(screen.getByTestId('donut-segment-0'));
    expect(within(screen.getByTestId('modal')).getByTestId('modal-title')).toHaveTextContent('Pool Actions (EU) — Offensive');
  });

  it('clicking a donut segment with an undefined datum does not open the pool modal', async () => {
    const { user } = renderDashboard([]);
    await user.click(screen.getByTestId('donut-null-segment'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('renders the pool table and treemap while the holdings are still undefined', () => {
    renderDashboard(undefined);
    expect(poolRow('Asie')).toBeInTheDocument();
    expect(screen.getByTestId('treemap')).toBeInTheDocument();
  });
});
