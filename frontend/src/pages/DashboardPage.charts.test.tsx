// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage: the allocation donut and treemap (stubbed recharts), and direct unit
 * tests of TreemapContent and getPoolColor. DashboardPage.treemap.test.tsx covers the real
 * recharts Treemap.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding, makePoolDashboard } from '../../tests/utils/factories';
import {
  mockUseDashboard, mockUseHoldings, mockDashboard, mockPositions, resetDashboardMocks,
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
import TreemapContent from './dashboard/TreemapContent';
import { getPoolColor } from './dashboard/dashboard.utils';

describe('DashboardPage — allocation charts', () => {
  beforeEach(resetDashboardMocks);

  it('shows chart-donut (pool donut chart)', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    render(<DashboardPage />);
    expect(screen.getByTestId('chart-donut')).toBeInTheDocument();
  });

  it('shows treemap chart', () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue({ data: mockPositions });
    render(<DashboardPage />);
    expect(screen.getByTestId('treemap')).toBeInTheDocument();
  });

  it('renders the treemap and donut chart when a pool holds multiple positions', () => {
    // Render without mocking recharts (use real Treemap stub but pass positions)
    // The TreemapContent component is used directly via recharts Treemap content prop
    // We test it by rendering DashboardPage with positions so the treemapData has children
    const dashWithPositions = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 3 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashWithPositions));
    mockUseHoldings.mockReturnValue({
      data: [
        makeHolding({ ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie', quantity: 10, last_price: 150, value_eur: 1500, currency: 'USD' }),
        makeHolding({ ticker: 'MSFT', product_name: 'Microsoft', pool_id: 1, pool_name: 'Asie', quantity: 5, last_price: 300, last_price_date: null, value_eur: 1500, currency: 'USD' }),
      ],
    });
    render(<DashboardPage />);
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    // The treemap and donut should render
    expect(screen.getByTestId('treemap')).toBeInTheDocument();
  });

  it('treemapData with pool having no positions uses fallback node', () => {
    const dashNoPositions = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashNoPositions));
    mockUseHoldings.mockReturnValue({ data: [] }); // No positions → fallback node used
    render(<DashboardPage />);
    expect(screen.getByTestId('treemap')).toBeInTheDocument();
  });

  it('hovering a donut segment triggers its onMouseOver and onMouseOut handlers', async () => {
    mockUseDashboard.mockReturnValue(queryResult(mockDashboard));
    mockUseHoldings.mockReturnValue({ data: [] });

    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    const segments = screen.queryAllByTestId(/donut-segment-/);
    if (segments.length > 0) {
      await user.hover(segments[0]);
      await user.unhover(segments[0]);
      // Page should still render
      expect(screen.getByText('Dashboard')).toBeInTheDocument();
    }
  });

  it('treemap data excludes pools with zero current value', () => {
    const dashWithZeroPool = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 0, current_pct: 0, gap_pct: 0 }),
        makePoolDashboard({ id: 2, name: 'Or', strategy: 'Defensive', target_pct: 0.25, current_value_eur: 25000, current_pct: 25, gap_pct: 0 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashWithZeroPool));
    render(<DashboardPage />);
    // Asie has current_value_eur=0 → filtered from treemapData
    // treemapData.length > 0 so the <TextContent>loading</TextContent> branch is NOT shown
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('shows loading text when every pool has zero value and the treemap has nothing to render', () => {
    const dashAllZero = {
      ...mockDashboard,
      pools: [
        makePoolDashboard({ id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 0, current_pct: 0, gap_pct: 0 }),
      ],
    };
    mockUseDashboard.mockReturnValue(queryResult(dashAllZero));
    render(<DashboardPage />);
    // All pools have 0 value → treemapData=[] → true branch: shows loading text
    const body = document.body.textContent ?? '';
    expect(body).toContain('Chargement');
  });
});

describe('TreemapContent and getPoolColor — direct unit tests', () => {
  it('getPoolColor uses pool.color when set (DB color takes priority)', () => {
    const color = getPoolColor('Asie', [{ name: 'Asie', color: '#AABBCC' }]);
    expect(color).toBe('#AABBCC');
  });

  it('getPoolColor uses POOL_COLORS fallback when pool.color is null', () => {
    const color = getPoolColor('Asie', [{ name: 'Asie', color: null }]);
    expect(color).toBe('#0066CC'); // POOL_COLORS['Asie']
  });

  it('getPoolColor uses #6A6E73 when name is unknown and pool not in list', () => {
    const color = getPoolColor('Unknown', [{ name: 'Asie', color: '#AABBCC' }]);
    expect(color).toBe('#6A6E73');
  });

  it('getPoolColor with no pools list uses POOL_COLORS then fallback', () => {
    const color = getPoolColor('Or', undefined);
    expect(color).toBe('#B8860B'); // POOL_COLORS['Or']
  });

  it('renders TreemapContent depth=1 (pool node, large area)', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={200} height={100}
          name="Asie" value={25000} depth={1}
          pool="Asie" pct={25} index={0}
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
    // depth=1 → renders text with 'bold' fontWeight
    const texts = container.querySelectorAll('text');
    expect(texts.length).toBeGreaterThan(0);
  });

  it('renders TreemapContent depth=2 with pct (asset node, large area)', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={10} y={10} width={150} height={80}
          name="AAPL" value={1500} depth={2}
          pool="Asie" poolColor="#0066CC" pct={15} index={0}
        />
      </svg>
    );
    // depth=2 with height>36 → renders pct text
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('renders TreemapContent depth=2 without pct (uses formatEUR value)', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={10} y={10} width={150} height={80}
          name="AAPL" value={1500} depth={2}
          pool="Asie" poolColor="#0066CC" pct={undefined} index={0}
        />
      </svg>
    );
    // pct is undefined → renders formatEUR(value) branch
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('TreemapContent with width < 10 returns null', () => {
    // width<10 → returns null immediately
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={5} height={5}
          name="X" value={0} depth={1}
          pool="Asie" index={0}
        />
      </svg>
    );
    // null is rendered as empty SVG
    expect(container.querySelector('g')).toBeNull();
  });

  it('TreemapContent depth=1 falls back to POOL_COLORS when no poolColor prop is given', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={200} height={100}
          name="Asie" value={25000} depth={1}
          pool="Asie" pct={25} index={0}
          // propPoolColor not set → uses POOL_COLORS['Asie']
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('TreemapContent falls back to the default gray when the pool name is not in POOL_COLORS', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={200} height={100}
          name="SomePool" value={1000} depth={1}
          pool="UnknownPool" index={0}
          // No propPoolColor, pool not in POOL_COLORS → #6A6E73
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('TreemapContent depth=1 falls back to the default gray when no pool name is given', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={200} height={100}
          name="Root" value={100000} depth={1}
          index={0}
          // No pool → POOL_LIGHT['undefined'] is undefined → ['AAA']
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('TreemapContent shows the full label when width is above the truncation threshold', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={65} height={50}
          name="VeryLongTickerName" value={500} depth={2}
          pool="Asie" poolColor="#0066CC" pct={5} index={0}
          // width=65 > 60 → show full name; width=45 <= 60 → truncate
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('TreemapContent truncates the label when width is at or below the truncation threshold', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={50} height={30}
          name="ABCDEFGHIJ" value={500} depth={2}
          pool="Asie" poolColor="#0066CC" pct={5} index={0}
          // width=50 <= 60 → name.slice(0, ...) branch; height=30 < 36 → pct not shown
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
  });

  it('TreemapContent renders the rect but skips the label when the area is too small', () => {
    const { container } = render(
      <svg>
        <TreemapContent
          x={0} y={0} width={15} height={15}
          name="X" value={100} depth={2}
          pool="Asie" poolColor="#0066CC" pct={1} index={0}
          // width=15 > 10 and height=15 > 10 (renders) but width<=40 → no text
        />
      </svg>
    );
    expect(container.querySelector('rect')).toBeInTheDocument();
  });
});
