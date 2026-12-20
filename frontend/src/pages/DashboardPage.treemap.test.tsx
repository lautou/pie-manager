// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for DashboardPage's asset treemap with the real recharts Treemap, so TreemapContent draws
 * the actual cells. Every other module is mocked as in the other DashboardPage tests.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding, makePoolDashboard } from '../../tests/utils/factories';
import {
  mockUseDashboard, mockUseHoldings, mockDashboard, resetDashboardMocks,
} from '../../tests/utils/dashboard-page-mocks';
import { DEFAULT_SERIES_COLOR } from '../theme/chartPalette';
import { poolShades } from '../utils/poolColors';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/dashboard-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/dashboard-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/dashboard-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/dashboard-page-mocks')).chartsMock());
vi.mock('../components/SyncBadge', async () => (await import('../../tests/utils/dashboard-page-mocks')).syncBadgeMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/dashboard-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/dashboard-page-mocks')).queriesMock());
// recharts is NOT mocked: the real Treemap lays out and renders the TreemapContent cells.

import DashboardPage from './DashboardPage';

/**
 * Makes every element `width` × `height` px, so recharts' ResponsiveContainer has a size: jsdom
 * lays nothing out. Since recharts 3.11 it measures clientWidth/clientHeight, no longer
 * getBoundingClientRect.
 */
function mockContainerSize(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
}

/** Renders the dashboard with these pools and holdings. */
function renderTreemap(pools: unknown[], holdings: unknown[]) {
  mockUseDashboard.mockReturnValue(queryResult({ ...mockDashboard, pools }));
  mockUseHoldings.mockReturnValue({ data: holdings });
  render(<DashboardPage />);
}

/** The labels of the treemap cells of one kind, in render order. */
const cellLabels = (kind: 'pool' | 'asset') =>
  Array.from(document.querySelectorAll(`text.dash-treemap-label--${kind}`)).map((t) => t.textContent);

const holding = (ticker: string, poolName: string, value: number) =>
  makeHolding({ ticker, product_name: ticker, pool_id: 1, pool_name: poolName, quantity: 1, last_price: value, value_eur: value, currency: 'EUR' });

describe('DashboardPage — TreemapContent with real recharts', () => {
  beforeEach(() => {
    resetDashboardMocks();
    (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    mockContainerSize(800, 300);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws no cell in a container too small for one', () => {
    mockContainerSize(5, 5);
    renderTreemap(mockDashboard.pools, [holding('AAPL', 'Asie', 15000)]);
    expect(document.querySelectorAll('rect')).toHaveLength(0);
  });

  it('draws a labelled cell per pool and per asset, each asset with its share of invested assets', () => {
    renderTreemap(mockDashboard.pools, [holding('AAPL', 'Asie', 15000), holding('MSFT', 'Asie', 10000)]);
    expect(cellLabels('pool')).toEqual(['Asie', 'Or']);
    // 15000 / 99000 = 15.2 %, 10000 / 99000 = 10.1 %; Or has no position, its single cell shows its 25 %
    expect(cellLabels('asset')).toEqual(['', 'AAPL', '15,2', 'MSFT', '10,1', 'Or', '25,0']);
  });

  it('a pool with no positions gets a single cell named after it', () => {
    renderTreemap(
      [makePoolDashboard({ id: 1, name: 'Yen', strategy: 'Defensive', target_pct: 0.25, current_value_eur: 20000, current_pct: 20, gap_pct: -5 })],
      [],
    );
    expect(cellLabels('pool')).toEqual(['Yen']);
    expect(cellLabels('asset')).toContain('Yen');
  });

  it.each([
    ['a stored colour', '#FF8000', poolShades('#FF8000')[0]],
    ['no stored nor fallback colour', null, poolShades(DEFAULT_SERIES_COLOR)[0]],
  ])('an asset of a pool with %s is filled in a shade of that colour', (_label, color, fill) => {
    renderTreemap(
      [makePoolDashboard({ id: 1, name: 'CustomPool', strategy: 'Offensive', target_pct: 0.25, current_value_eur: 15000, current_pct: 15, gap_pct: -10, color })],
      [holding('CUSTOM', 'CustomPool', 100)],
    );
    const assetRects = Array.from(document.querySelectorAll<SVGRectElement>('rect')).filter((r) => r.style.cursor === 'pointer');
    expect(assetRects).toHaveLength(1);
    expect(assetRects[0]).toHaveStyle({ fill });
  });
});
