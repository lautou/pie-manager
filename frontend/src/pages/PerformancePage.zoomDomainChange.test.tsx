// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PerformancePage's zoom changes: Victory's onZoomDomainChange on each chart (applied,
 * or ignored while a brush drag is in progress), brush edge cases (clamping, no data, leaving
 * the chart), multi-series legend selection and the holdings modal's pool order. See also
 * PerformancePage.zoomBrushBasics.test.tsx and PerformancePage.edgeCaseFallbacks.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding } from '../../tests/utils/factories';
import {
  mockUseHoldingsAtDate, mockDailySnapshots, twrr, snapshot, recentDates, series2,
  resetPerformanceMocks, renderPerformance, mockChartRect, indexPlot, patrimoinePlot,
  zoomOf, dragBrush, brushOverlay, resetZoomButtons, openSnapshot, legendButton, isLegendHidden,
  showAllButton, fireZoomDomainChange, linePoints,
} from '../../tests/utils/performance-page-mocks';

vi.mock('react-router-dom', async () => (await import('../../tests/utils/performance-page-mocks')).routerMock());
vi.mock('@patternfly/react-core', async () => (await import('../../tests/utils/performance-page-mocks')).coreMock());
vi.mock('@patternfly/react-table', async () => (await import('../../tests/utils/performance-page-mocks')).tableMock());
vi.mock('@patternfly/react-charts/victory', async () => (await import('../../tests/utils/performance-page-mocks')).chartsMock());
vi.mock('victory-zoom-container', async () => (await import('../../tests/utils/performance-page-mocks')).zoomContainerMock());
vi.mock('../utils/format', async (importOriginal) =>
  (await import('../../tests/utils/performance-page-mocks')).formatMock(await importOriginal<typeof import('../utils/format')>()));
vi.mock('../api/queries', async () => (await import('../../tests/utils/performance-page-mocks')).queriesMock());

import PerformancePage from './PerformancePage';
import { MIN_ZOOM_INDEX_MS } from './performance/performance.utils';

const render_ = (daily: unknown = [], twrrData?: unknown) => renderPerformance(PerformancePage, daily, twrrData);
const ms = (iso: string) => new Date(iso).getTime();

/** One case per chart whose zoom container reports domain changes: the data that draws it, the
 *  index view toggle to open (if any) and the plot it lives in. */
const ZOOMABLE_CHARTS: [string, (d1: string, d2: string) => { daily: unknown[]; data: unknown; toggle?: string; plot: () => HTMLElement }][] = [
  ['total', (d1, d2) => ({ daily: [], data: twrr({ total: series2(d1, d2, 110) }), plot: indexPlot })],
  ['strategie', (d1, d2) => ({
    daily: [], data: twrr({ offensive: series2(d1, d2, 105), defensive: series2(d1, d2, 98) }),
    toggle: 'Offensif / Défensif', plot: indexPlot,
  })],
  ['pools', (d1, d2) => ({ daily: [], data: twrr({ pools: { Asie: series2(d1, d2, 110) } }), toggle: 'Pools', plot: indexPlot })],
  ['positions', (d1, d2) => ({ daily: [], data: twrr({ positions: { AAPL: series2(d1, d2, 120) } }), toggle: 'Positions', plot: indexPlot })],
  ['patrimoine', (d1, d2) => ({ daily: [snapshot(1, d1, 10000), snapshot(2, d2, 11000)], data: twrr(), plot: patrimoinePlot })],
];

/** Renders the chart of `name`, under MAX when it is an index view other than total. */
async function renderZoomableChart(name: string) {
  const [d1, d2] = recentDates();
  const { daily, data, toggle, plot } = ZOOMABLE_CHARTS.find(([n]) => n === name)![1](d1, d2);
  const user = render_(daily, data);
  if (toggle) {
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId(`toggle-${toggle}`));
  }
  return { d1, d2, plot };
}

describe('PerformancePage — zoom domain changes and related chart/pool interactions', () => {
  beforeEach(() => {
    resetPerformanceMocks();
    mockChartRect();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the holdings modal sorts named pools by total value, largest first', async () => {
    mockUseHoldingsAtDate.mockReturnValue(queryResult([
      makeHolding({ ticker: 'A001', pool_id: 1, pool_name: 'Asie', quantity: 1, last_price: 100, value_eur: 100, currency: 'EUR' }),
      makeHolding({ ticker: 'O001', pool_id: 2, pool_name: 'Or', quantity: 1, last_price: 500, value_eur: 5000, currency: 'EUR' }),
      makeHolding({ ticker: 'O002', pool_id: 2, pool_name: 'Or', quantity: 1, last_price: 300, value_eur: 3000, currency: 'EUR' }),
    ]));
    const user = render_(mockDailySnapshots);

    const modal = await openSnapshot(user, '2024-01-01');
    expect(within(modal).getAllByRole('table').map((t) => t.getAttribute('aria-label'))).toEqual(['Or', 'Asie']);
  });

  it.each([
    ['Pools', 'pools', ['Asie', 'Or', 'Energie']],
    ['Positions', 'positions', ['AAPL', 'MSFT', 'TSLA']],
  ])('%s view: selecting a second series adds it to the visible ones, and ↺ Tout afficher clears the filter', async (toggle, key, names) => {
    const [d1, d2] = recentDates();
    const [first, hidden, added] = names;
    const user = render_([], twrr({ [key]: { [first]: series2(d1, d2, 110), [hidden]: series2(d1, d2, 95), [added]: series2(d1, d2, 105) } }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId(`toggle-${toggle}`));

    await user.click(legendButton(first));
    await user.click(legendButton(added));
    expect(isLegendHidden(first)).toBe(false);
    expect(isLegendHidden(added)).toBe(false);
    expect(isLegendHidden(hidden)).toBe(true);
    expect(linePoints(indexPlot())).toEqual(['100,110', '100,105']);

    await user.click(showAllButton()!);
    expect(isLegendHidden(hidden)).toBe(false);
    expect(linePoints(indexPlot())).toHaveLength(3);
  });

  it('clicking Total from another view switches the index chart back to the total series', async () => {
    const user = render_(mockDailySnapshots);
    await user.click(screen.getByTestId('toggle-Offensif / Défensif'));
    await user.click(screen.getByTestId('toggle-Total'));

    expect(screen.getByTestId('toggle-Total')).toHaveAttribute('data-selected', 'true');
    expect(within(indexPlot()).getByTestId('chart')).toHaveAttribute('data-aria', 'Indice de performance base 100');
  });

  it('leaving the index chart clears an active brush', () => {
    render_(mockDailySnapshots);
    fireEvent.mouseDown(indexPlot(), { clientX: 100, clientY: 50 });
    expect(brushOverlay(indexPlot())).toBeInTheDocument();

    fireEvent.mouseLeave(indexPlot());
    expect(brushOverlay(indexPlot())).toBeNull();
  });

  it('releasing the mouse over the index chart without a prior mouse down changes nothing', () => {
    render_(mockDailySnapshots);
    const before = zoomOf(indexPlot());
    fireEvent.mouseUp(indexPlot());
    expect(zoomOf(indexPlot())).toEqual(before);
    expect(resetZoomButtons()).toHaveLength(0);
  });

  it('a brush narrower than the minimum zoom window is widened to that minimum', () => {
    render_(mockDailySnapshots);
    // 10px over a 740px-wide plot of a one-year range ≈ 5 days, under the 60-day minimum
    dragBrush(indexPlot(), 300, 310);
    const { start, end } = zoomOf(indexPlot());
    expect(ms(end) - ms(start)).toBe(MIN_ZOOM_INDEX_MS);
  });

  it('under MAX, a brush on an index chart with no data zooms nothing', async () => {
    const user = render_([snapshot(1, '2024-01-01', 10000)], twrr());
    await user.click(screen.getByRole('button', { name: 'MAX' }));

    // The index chart draws nothing, so its brush has no time range to map onto
    expect(within(indexPlot()).queryByTestId('chart')).toBeNull();
    dragBrush(indexPlot(), 100, 500);
    expect(resetZoomButtons()).toHaveLength(0);
  });

  it('under MAX, a brush on the index chart zooms inside the full data range', async () => {
    const user = render_(mockDailySnapshots, twrr({
      total: [{ date: '2020-01-01', index: 100 }, { date: '2024-01-01', index: 110 }],
    }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    expect(zoomOf(indexPlot())).toEqual({ start: '', end: '' });

    dragBrush(indexPlot(), 100, 500);
    const { start, end } = zoomOf(indexPlot());
    expect(ms(start)).toBeGreaterThan(ms('2020-01-01'));
    expect(ms(end)).toBeLessThan(ms('2024-01-01'));
    expect(resetZoomButtons()).toHaveLength(1);
  });

  it.each(ZOOMABLE_CHARTS.map(([name]) => name))('onZoomDomainChange on the %s chart applies the new domain', async (name) => {
    const { d1, d2, plot } = await renderZoomableChart(name);
    const start = new Date(d1);
    const end = new Date(d2);

    await fireZoomDomainChange({ x: [start, end] });
    expect(zoomOf(plot())).toEqual({ start: start.toISOString(), end: end.toISOString() });
    expect(resetZoomButtons()).toHaveLength(1);
  });

  it.each(ZOOMABLE_CHARTS.map(([name]) => name))('onZoomDomainChange on the %s chart ignores the new domain while a brush drag is in progress', async (name) => {
    const { d1, d2, plot } = await renderZoomableChart(name);
    const before = zoomOf(plot());
    await act(async () => {
      fireEvent.mouseDown(plot(), { clientX: 100, clientY: 50 });
    });

    // The callback captured after the re-render sees the active brush
    await fireZoomDomainChange({ x: [new Date(d1), new Date(d2)] });
    expect(zoomOf(plot())).toEqual(before);
    expect(resetZoomButtons()).toHaveLength(0);
  });
});
