// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: the allocation donut and treemap (stubbed recharts), and direct unit
 * tests of TreemapContent. DashboardPage.treemap.test.tsx covers the real
 * recharts Treemap.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding, makePoolDashboard } from '../../tests/utils/factories';
import {
  mockUseDashboard, mockUseHoldings, mockDashboard, mockPositions, resetDashboardMocks,
} from '../../tests/utils/dashboard-page-mocks';
import { DEFAULT_SERIES_COLOR, POOL_COLORS } from '../theme/chartPalette';
import { poolShades } from '../utils/poolColors';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/dashboard-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/dashboard-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/dashboard-page-mocks')).chartsMock());
vi.mock('recharts', async () => (await import('../../tests/utils/dashboard-page-mocks')).rechartsMockWithData());
vi.mock('../components/SyncBadge', async () => (await import('../../tests/utils/dashboard-page-mocks')).syncBadgeMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/dashboard-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/dashboard-page-mocks')).queriesMock());

import DashboardPage from './DashboardPage';
import TreemapContent from './dashboard/TreemapContent';

const asie = (overrides: Record<string, unknown> = {}) =>
  makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0, ...overrides });

/** Renders the dashboard with `pools` (default: mockDashboard's) and `holdings`. */
function renderDashboard(holdings: unknown[] = [], pools?: unknown[]) {
  mockUseDashboard.mockReturnValue(queryResult(pools ? { ...mockDashboard, pools } : mockDashboard));
  mockUseHoldings.mockReturnValue({ data: holdings });
  render(<DashboardPage />);
}

/** The treemap data, reduced to each node's name, value and (for assets) pct. */
function treemapNodes(): { name: string; children: { name: string; value: number; pct: number }[] }[] {
  const data = JSON.parse(screen.getByTestId('treemap-data').textContent!);
  return data.map((pool: any) => ({
    name: pool.name,
    children: pool.children.map((c: any) => ({ name: c.name, value: c.value, pct: c.pct })),
  }));
}

describe('DashboardPage — allocation charts', () => {
  beforeEach(resetDashboardMocks);

  it('the donut has one labelled slice per pool, with its share and value', () => {
    renderDashboard();
    expect(screen.getByTestId('chart-donut')).toHaveAttribute(
      'data-labels', 'Asie (25.0 %)\n25000.00 €|Or (25.0 %)\n25000.00 €');
  });

  it('the treemap nests each pool positions under it, their pct relative to invested assets', () => {
    renderDashboard([
      ...mockPositions,
      makeHolding({ ticker: 'MSFT', pool_id: 1, pool_name: 'Asie', quantity: 5, last_price: 300, value_eur: 990, currency: 'USD' }),
    ]);
    expect(treemapNodes()).toEqual([
      // 1500 / 99000 invested and 990 / 99000
      { name: 'Asie', children: [
        { name: 'AAPL', value: 1500, pct: 1500 / 99000 * 100 },
        { name: 'MSFT', value: 990, pct: 1 },
      ] },
      // Or holds no position: a single node for the pool itself
      { name: 'Or', children: [{ name: 'Or', value: 25000, pct: 25 }] },
    ]);
  });

  it('leaves pools with zero current value out of the treemap', () => {
    renderDashboard([], [
      asie({ current_value_eur: 0, current_pct: 0 }),
      makePoolDashboard({ id: 2, name: 'Or', strategy: 'Defensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0 }),
    ]);
    expect(treemapNodes().map((n) => n.name)).toEqual(['Or']);
  });

  it('shows an empty state, not a loading text, when every pool has zero value', () => {
    renderDashboard([], [asie({ current_value_eur: 0, current_pct: 0 })]);
    expect(screen.getByText('Aucun actif investi pour le moment.')).toBeInTheDocument();
    expect(screen.queryByText('Chargement…')).toBeNull();
    expect(screen.queryByTestId('treemap')).toBeNull();
  });

  it('shows a loading text instead of the treemap while the holdings load', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue({ data: undefined, isLoading: true });
    render(<DashboardPage />);
    expect(screen.getByText('Chargement…')).toBeInTheDocument();
    expect(screen.queryByTestId('treemap')).toBeNull();
  });
});

describe('TreemapContent — direct unit tests', () => {
  /** Asserts the cell's fill (a design token is kept as written, a hex is normalised by jsdom). */
  function expectFill(rect: Element | null, fill: string) {
    if (fill.startsWith('var(')) expect(rect!.getAttribute('style')).toContain(`fill: ${fill}`);
    else expect(rect).toHaveStyle({ fill });
  }

  /** Renders one treemap cell and returns its rect fill and label texts. */
  function renderCell(props: Partial<Parameters<typeof TreemapContent>[0]>) {
    const { container } = render(
      <svg>
        <TreemapContent x={0} y={0} width={200} height={100} name="Asie" value={25000} depth={1} index={0} {...props} />
      </svg>,
    );
    const rect = container.querySelector('rect');
    return {
      group: container.querySelector('g'),
      rect,
      cursor: rect ? (rect as SVGRectElement).style.cursor : null,
      texts: Array.from(container.querySelectorAll('text')).map((t) => t.textContent),
    };
  }

  it.each([
    ['a pool node is filled with its given colour and labelled in bold',
      { pool: 'Asie', poolColor: '#123456' }, '#123456', ['Asie']],
    ['a pool node falls back to POOL_COLORS without a given colour',
      { pool: 'Asie' }, POOL_COLORS.Asie, ['Asie']],
    ['a pool node of an unknown pool falls back to the default gray',
      { name: 'SomePool', pool: 'UnknownPool' }, DEFAULT_SERIES_COLOR, ['SomePool']],
    ['a pool node with no pool name falls back to the default gray',
      { name: 'Root' }, DEFAULT_SERIES_COLOR, ['Root']],
  ])('TreemapContent: %s', (_name, props, fill, texts) => {
    const cell = renderCell(props);
    expectFill(cell.rect, fill);
    expect(cell.cursor).toBe('default');
    expect(cell.texts).toEqual(texts);
  });

  it.each([
    ['shows its pct under the name', { pct: 15 }, poolShades('#0066CC')[0], ['AAPL', '15,0']],
    ['shows its EUR value when it has no pct', { pct: undefined }, poolShades('#0066CC')[0], ['AAPL', '1500.00 €']],
    ['takes the shade of its index', { pct: 15, index: 1 }, poolShades('#0066CC')[1], ['AAPL', '15,0']],
    // Regression: shades used to come from a palette keyed by pool name, ignoring a colour the user changed
    ['takes its shades from the pool colour it is given', { pct: 15, poolColor: '#FF8000' }, poolShades('#FF8000')[0], ['AAPL', '15,0']],
    ['of an unknown pool with no colour takes shades of the default gray',
      { pct: 15, pool: 'UnknownPool', poolColor: undefined }, poolShades(DEFAULT_SERIES_COLOR)[0], ['AAPL', '15,0']],
  ])('TreemapContent: an asset node %s', (_name, props, fill, texts) => {
    const cell = renderCell({ x: 10, y: 10, width: 150, height: 80, name: 'AAPL', value: 1500, depth: 2, pool: 'Asie', poolColor: '#0066CC', ...props });
    expectFill(cell.rect, fill);
    expect(cell.cursor).toBe('pointer');
    expect(cell.texts).toEqual(texts);
  });

  it('TreemapContent renders nothing when the cell is narrower than 10px', () => {
    expect(renderCell({ width: 5, height: 5, name: 'X', value: 0 }).group).toBeNull();
  });

  it.each([
    ['shows the full label above the truncation width', { width: 65, height: 50, name: 'VeryLongTickerName' }, ['VeryLongTickerName', '5,0']],
    // 50px wide → first 7 characters; 30px tall → no pct line
    ['truncates the label at or below the truncation width', { width: 50, height: 30, name: 'ABCDEFGHIJ' }, ['ABCDEFG']],
    ['skips the label when the area is too small', { width: 15, height: 15, name: 'X' }, []],
  ])('TreemapContent %s', (_name, props, texts) => {
    const cell = renderCell({ x: 0, y: 0, value: 500, depth: 2, pool: 'Asie', poolColor: '#0066CC', pct: 5, ...props });
    expect(cell.group).toBeInTheDocument();
    expect(cell.texts).toEqual(texts);
  });
});
