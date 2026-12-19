// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PerformancePage's brush/zoom drag basics and the index chart's legend (strategy,
 * pool and position solo toggles and "show all"). See also PerformancePage.zoomDomainChange.test.tsx
 * and PerformancePage.edgeCaseFallbacks.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding } from '../../tests/utils/factories';
import {
  mockUseHoldingsAtDate, mockDailySnapshots, twrr, snapshot, recentDates, series2,
  resetPerformanceMocks, renderPerformance, mockChartRect, indexPlot, patrimoinePlot, chartPlots,
  zoomOf, linePoints, dragBrush, brushOverlay, resetZoomButtons, openSnapshot, legendButton,
  isLegendHidden, showAllButton, mockUsePools,
} from '../../tests/utils/performance-page-mocks';
import { DEFAULT_SERIES_COLOR, HOLDING_COLORS, POOL_COLORS } from '../theme/chartPalette';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/performance-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/performance-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/performance-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/performance-page-mocks')).chartsMock());
vi.mock('victory-zoom-container', async () => (await import('../../tests/utils/performance-page-mocks')).zoomContainerMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/performance-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/performance-page-mocks')).queriesMock());

import PerformancePage from './PerformancePage';
import { scaleToDateRange } from './performance/performance.utils';

const render_ = (daily: unknown = [], twrrData?: unknown) => renderPerformance(PerformancePage, daily, twrrData);
const ms = (iso: string) => new Date(iso).getTime();

/** Asserts `after` is a non-empty range strictly inside `before`. */
function expectNarrowerZoom(after: { start: string; end: string }, before: { start: string; end: string }) {
  expect(ms(after.start)).toBeLessThan(ms(after.end));
  expect(ms(after.start)).toBeGreaterThan(ms(before.start));
  expect(ms(after.end)).toBeLessThan(ms(before.end));
}

describe('PerformancePage — brush zoom and legend toggles', () => {
  beforeEach(() => {
    resetPerformanceMocks();
    mockChartRect();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a wide brush drag on the index chart zooms it to the brushed range and leaves the wealth chart alone', () => {
    render_(mockDailySnapshots);
    const indexBefore = zoomOf(indexPlot());
    const wealthBefore = zoomOf(patrimoinePlot());

    dragBrush(indexPlot(), 100, 400);
    expectNarrowerZoom(zoomOf(indexPlot()), indexBefore);
    expect(zoomOf(patrimoinePlot())).toEqual(wealthBefore);
    expect(resetZoomButtons()).toHaveLength(1);
  });

  it('a wide brush drag on the wealth chart zooms it to the brushed range and leaves the index chart alone', () => {
    render_(mockDailySnapshots);
    const indexBefore = zoomOf(indexPlot());
    const wealthBefore = zoomOf(patrimoinePlot());

    dragBrush(patrimoinePlot(), 100, 600);
    expectNarrowerZoom(zoomOf(patrimoinePlot()), wealthBefore);
    expect(zoomOf(indexPlot())).toEqual(indexBefore);
    expect(resetZoomButtons()).toHaveLength(1);
  });

  it('a brush on the wealth chart does not zoom under MAX when it has a single snapshot', async () => {
    const user = render_([snapshot(1, '2024-01-01', 10000)], twrr());
    await user.click(screen.getByRole('button', { name: 'MAX' }));

    dragBrush(patrimoinePlot(), 100, 600);
    expect(zoomOf(patrimoinePlot())).toEqual({ start: '', end: '' });
    expect(resetZoomButtons()).toHaveLength(0);
  });

  it('moving over the index chart without a brush shows the crosshair, not a brush', () => {
    render_(mockDailySnapshots);
    fireEvent.mouseMove(indexPlot(), { clientX: 400, clientY: 50 });
    expect(within(indexPlot()).getByTestId('crosshair-tooltip')).toBeInTheDocument();
    expect(brushOverlay(indexPlot())).toBeNull();
  });

  it('strategie view: clicking Offensif shows it alone, clicking it again shows both strategies', async () => {
    const user = render_([], twrr({
      total: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 110 }],
      offensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 105 }],
      defensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 98 }],
    }));
    await user.click(screen.getByTestId('toggle-Offensif / Défensif'));

    await user.click(legendButton('Offensif'));
    expect(isLegendHidden('Défensif')).toBe(true);
    expect(linePoints(indexPlot())).toHaveLength(1);

    await user.click(legendButton('Offensif'));
    expect(isLegendHidden('Offensif')).toBe(false);
    expect(isLegendHidden('Défensif')).toBe(false);
    expect(linePoints(indexPlot())).toHaveLength(2);
    expect(showAllButton()).toBeNull();
  });

  it.each([
    ['Offensif / Défensif', twrr({
      offensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 105 }],
      defensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 98 }],
    }), 'Offensif', 'Défensif'],
    ['Pools', twrr({
      pools: {
        Asie: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 110 }],
        Or: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 95 }],
      },
    }), 'Asie', 'Or'],
    ['Positions', twrr({
      positions: {
        AAPL: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 120 }],
        TSLA: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 80 }],
      },
    }), 'AAPL', 'TSLA'],
  ])('%s view: ↺ Tout afficher appears once a series is hidden and shows every series again', async (toggle, data, first, second) => {
    const user = render_([], data);
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId(`toggle-${toggle}`));
    expect(showAllButton()).toBeNull();

    await user.click(legendButton(first));
    expect(isLegendHidden(second)).toBe(true);
    expect(linePoints(indexPlot())).toHaveLength(1);

    await user.click(showAllButton()!);
    expect(showAllButton()).toBeNull();
    expect(isLegendHidden(second)).toBe(false);
    expect(linePoints(indexPlot())).toHaveLength(2);
  });

  it('positions with a long ticker name (>12 chars) show a truncated legend label', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const user = render_([], twrr({ positions: { VERYLONGTICKERNAME: [{ date: today, index: 100 }] } }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Positions'));

    expect(legendButton('VERYLONGTICK…')).toBeInTheDocument();
    expect(screen.queryByText('VERYLONGTICKERNAME')).toBeNull();
  });

  it('the holdings modal lists the unassigned holdings last', async () => {
    mockUseHoldingsAtDate.mockReturnValue(queryResult([
      makeHolding({ ticker: 'AAPL', pool_id: 1, pool_name: 'Asie', quantity: 10, last_price: 150, value_eur: 2000, currency: 'USD' }),
      // The largest group, still listed last
      makeHolding({ ticker: 'TSLA', pool_id: null, pool_name: null, quantity: 5, last_price: 200, value_eur: 5000, currency: 'USD' }),
      makeHolding({ ticker: 'GLD', pool_id: 2, pool_name: 'Or', quantity: 1, last_price: 1000, value_eur: 1000, currency: 'USD' }),
    ]));
    const user = render_(mockDailySnapshots);

    const modal = await openSnapshot(user, '2024-01-01');
    const tables = within(modal).getAllByRole('table').map((t) => t.getAttribute('aria-label'));
    expect(tables).toEqual(['Asie', 'Or', 'Non assigné']);
  });

  it('rebases the index to the first point when no point falls inside the zoom window', () => {
    render_([], twrr({ total: [{ date: '2020-01-01', index: 50 }] }));
    expect(linePoints(indexPlot())).toEqual(['100']);
  });

  it('the wealth chart reset zoom button zooms back to the selected time scale after a brush zoom', async () => {
    const user = render_(mockDailySnapshots);
    dragBrush(patrimoinePlot(), 100, 500);
    expect(resetZoomButtons()).toHaveLength(1);

    await user.click(resetZoomButtons()[0]);
    const [start, end] = scaleToDateRange('1Y')!.x;
    expect(zoomOf(patrimoinePlot())).toEqual({ start: start.toISOString(), end: end.toISOString() });
    expect(resetZoomButtons()).toHaveLength(0);
  });

  it('pools chart draws one line per pool, with the fallback colour for a pool not in POOL_COLORS', async () => {
    const [d1, d2] = recentDates();
    const user = render_([], twrr({
      total: series2(d1, d2, 110),
      pools: { Asie: series2(d1, d2, 110), UnknownPool: series2(d1, d2, 105) },
    }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Pools'));

    expect(legendButton('Asie')).toBeInTheDocument();
    expect(legendButton('UnknownPool')).toBeInTheDocument();
    const strokes = within(indexPlot()).getAllByTestId('chart-line').map((l) => l.dataset.stroke);
    expect(strokes).toEqual([POOL_COLORS.Asie, DEFAULT_SERIES_COLOR]);
  });

  // Regression: the curves used the built-in palette and ignored a colour the user changed
  it('pools chart draws a pool in its stored colour', async () => {
    mockUsePools.mockReturnValue(queryResult([{ id: 1, name: 'Asie', color: '#FF8000' }]));
    const [d1, d2] = recentDates();
    const user = render_([], twrr({ total: series2(d1, d2, 110), pools: { Asie: series2(d1, d2, 110) } }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Pools'));

    const strokes = within(indexPlot()).getAllByTestId('chart-line').map((l) => l.dataset.stroke);
    expect(strokes).toEqual(['#FF8000']);
  });

  it('positions chart draws one line per position, coloured in holding-palette order', async () => {
    const [d1, d2] = recentDates();
    const user = render_([], twrr({
      total: series2(d1, d2, 110),
      positions: { AAPL: series2(d1, d2, 120), TSLA: series2(d1, d2, 80) },
    }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Positions'));

    const lines = within(indexPlot()).getAllByTestId('chart-line');
    expect(lines.map((l) => l.dataset.stroke)).toEqual([HOLDING_COLORS[0], HOLDING_COLORS[1]]);
    expect(lines.map((l) => l.dataset.points)).toEqual(['100,120', '100,80']);
  });

  it('the wealth chart draws the brush rectangle while dragging and removes it on release', () => {
    const manySnapshots = Array.from({ length: 5 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - (i + 1) * 10);
      return snapshot(i + 1, d.toISOString().slice(0, 10), 10000 + i * 500);
    });
    render_(manySnapshots, twrr());
    expect(screen.getByText(/Évolution du patrimoine/i)).toBeInTheDocument();
    const plot = patrimoinePlot();
    expect(chartPlots()).toHaveLength(2);

    fireEvent.mouseDown(plot, { clientX: 100, clientY: 50 });
    fireEvent.mouseMove(plot, { clientX: 200, clientY: 50 });
    expect(brushOverlay(plot)).toHaveStyle({ left: '100px', width: '100px' });
    expect(brushOverlay(indexPlot())).toBeNull();
    fireEvent.mouseUp(plot);
    expect(brushOverlay(plot)).toBeNull();
  });
});
