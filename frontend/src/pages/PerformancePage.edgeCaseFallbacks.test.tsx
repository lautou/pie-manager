// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PerformancePage's data-fallback edge cases (null TWRR/daily data/currency, empty
 * series, zero totals, downsampling), the brush handlers when the chart has no bounding rect,
 * and the chart width measurement. See also PerformancePage.zoomBrushBasics.test.tsx and
 * PerformancePage.zoomDomainChange.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { queryResult } from '../../tests/utils/queries-mock';
import { makeHolding } from '../../tests/utils/factories';
import {
  mockUseDailySnapshots, mockUseHoldingsAtDate, mockUseTWRR, mockTWRR, mockDailySnapshots,
  twrr, snapshot, recentDates, series2, monthsAgo, NoopResizeObserver,
  resetPerformanceMocks, renderPerformance, mockChartRect, indexPlot, patrimoinePlot,
  zoomOf, linePoints, brushOverlay, resetZoomButtons, openSnapshot, legendButton, isLegendHidden,
  fireZoomDomainChange,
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

const render_ = (daily: unknown = [], twrrData?: unknown) => renderPerformance(PerformancePage, daily, twrrData);

/** Makes `el.getBoundingClientRect()` return null, as before the element is laid out. */
const dropRect = (el: HTMLElement) => { el.getBoundingClientRect = () => null as any; };

describe('PerformancePage — data fallbacks and brush guards', () => {
  beforeEach(() => {
    resetPerformanceMocks();
    mockChartRect();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    (globalThis as any).ResizeObserver = NoopResizeObserver;
  });

  it('the holdings modal shows an empty pool share when the snapshot total is zero', async () => {
    mockUseHoldingsAtDate.mockReturnValue(queryResult([
      makeHolding({ ticker: 'AAPL', pool_id: 1, pool_name: 'Asie', quantity: 10, last_price: 150, value_eur: 2000, currency: 'USD' }),
    ]));
    const user = render_([snapshot(1, '2024-01-01', 0)]);

    const modal = await openSnapshot(user, '2024-01-01');
    const header = modal.querySelector('.chart-pool-header') as HTMLElement;
    expect(within(header).getByText('2000.00 €')).toBeInTheDocument();
    expect(within(header).getByText('', { selector: '.chart-pool-pct' })).toHaveTextContent(/^$/);
  });

  it('the holdings modal prices a holding with no currency in EUR', async () => {
    mockUseHoldingsAtDate.mockReturnValue(queryResult([
      { ticker: 'AAPL', product_name: 'Apple', pool_id: 1, pool_name: 'Asie',
        quantity: 10, last_price: 150, last_price_date: '2024-01-01',
        last_price_source: 'yahoo', value_eur: 2000, currency: null },
    ]));
    const user = render_(mockDailySnapshots);

    const modal = await openSnapshot(user, '2024-01-01');
    expect(within(modal).getByText('150 EUR')).toBeInTheDocument();
  });

  it('onZoomDomainChange passes a domain with no x range through unclamped', async () => {
    const [d1, d2] = recentDates();
    render_([], twrr({ total: series2(d1, d2, 110) }));
    expect(zoomOf(indexPlot()).start).not.toBe('');

    await fireZoomDomainChange({ y: [80, 120] });
    expect(zoomOf(indexPlot())).toEqual({ start: '', end: '' });
    expect(resetZoomButtons()).toHaveLength(1);
  });

  it('keeps the raw index values when the rebase reference point is zero', () => {
    const today = new Date().toISOString().slice(0, 10);
    render_([], twrr({ total: [{ date: monthsAgo(6), index: 0 }, { date: today, index: 100 }] }));
    expect(linePoints(indexPlot())).toEqual(['0,100']);
  });

  it('the strategie chart is drawn when only the defensive series has data', async () => {
    const [d1, d2] = recentDates();
    const user = render_([], twrr({ defensive: series2(d1, d2, 98) }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Offensif / Défensif'));

    expect(within(indexPlot()).getByTestId('chart')).toHaveAttribute('data-aria', 'Indice offensif/défensif base 100');
    expect(linePoints(indexPlot())).toEqual(['', '100,98']);
  });

  it('deselecting one of two selected strategies leaves the other one alone', async () => {
    const user = render_([], twrr({
      offensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 105 }],
      defensive: [{ date: '2024-01-01', index: 100 }, { date: '2024-06-01', index: 98 }],
    }));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId('toggle-Offensif / Défensif'));

    await user.click(legendButton('Offensif')); // solo Offensif
    await user.click(legendButton('Défensif')); // add Défensif
    await user.click(legendButton('Offensif')); // remove Offensif
    expect(isLegendHidden('Offensif')).toBe(true);
    expect(isLegendHidden('Défensif')).toBe(false);
    expect(linePoints(indexPlot())).toEqual(['100,98']);
  });

  it('renders empty index and TWRR figures when the TWRR query returns null', () => {
    render_([], null);
    expect(screen.getByRole('heading', { name: 'Performance' })).toBeInTheDocument();
    expect(within(indexPlot()).queryByTestId('chart')).toBeNull();
    expect(screen.queryByText(/^[+-]\d/)).toBeNull();
  });

  it.each([
    ['Pools', { pools: { EmptyPool: [] } }, 'EmptyPool'],
    ['Positions', { positions: { EmptyPos: [] } }, 'EmptyPos'],
  ])('the %s view leaves out a series with no TWRR points', async (toggle, parts, name) => {
    const user = render_([], twrr(parts));
    await user.click(screen.getByRole('button', { name: 'MAX' }));
    await user.click(screen.getByTestId(`toggle-${toggle}`));

    expect(screen.queryByRole('button', { name })).toBeNull();
    expect(linePoints(indexPlot())).toEqual([]);
  });

  it('treats a null daily snapshots response as no snapshots', () => {
    mockUseDailySnapshots.mockReturnValue(queryResult(null));
    mockUseTWRR.mockReturnValue(queryResult(mockTWRR));
    render(<PerformancePage />);
    expect(screen.getByText('Aucun snapshot disponible.')).toBeInTheDocument();
    expect(screen.getByText('Aucune donnée disponible.')).toBeInTheDocument();
  });

  it('downsampling keeps the final data point even when it falls off the sampling step', () => {
    // 300 snapshots → step 2: indexes 0, 2, … 298 (150 points) plus the last one, 299
    const largeSnapshots = Array.from({ length: 300 }, (_, i) => {
      const d = new Date('2020-01-01');
      d.setDate(d.getDate() + i);
      return snapshot(i + 1, d.toISOString().slice(0, 10), 10000 + i);
    });
    render_(largeSnapshots);

    const points = within(patrimoinePlot()).getByTestId('chart-area').dataset.points!.split(',');
    expect(points).toHaveLength(151);
    expect(points.slice(-2)).toEqual(['10298', '10299']);
  });

  it('starting a brush drag is a no-op when the chart element has no bounding rect', () => {
    render_(mockDailySnapshots);
    const plot = indexPlot();
    dropRect(plot);
    fireEvent.mouseDown(plot, { clientX: 100, clientY: 50 });
    expect(brushOverlay(plot)).toBeNull();
  });

  it('moving an active brush is a no-op when the chart element has no bounding rect', () => {
    render_(mockDailySnapshots);
    const plot = indexPlot();
    fireEvent.mouseDown(plot, { clientX: 100, clientY: 50 });
    dropRect(plot);
    fireEvent.mouseMove(plot, { clientX: 200, clientY: 50 });
    expect(brushOverlay(plot)).toHaveStyle({ left: '100px', width: '0px' });
  });

  it('ending a brush drag zooms nothing when the chart element has no bounding rect', () => {
    render_(mockDailySnapshots);
    const plot = indexPlot();
    const before = zoomOf(plot);
    fireEvent.mouseDown(plot, { clientX: 100, clientY: 50 });
    fireEvent.mouseMove(plot, { clientX: 300, clientY: 50 });
    dropRect(plot);
    fireEvent.mouseUp(plot);
    expect(brushOverlay(plot)).toBeNull();
    expect(zoomOf(plot)).toEqual(before);
    expect(resetZoomButtons()).toHaveLength(0);
  });

  it('observes the chart container once loading finishes', () => {
    const observed: Element[] = [];
    (globalThis as any).ResizeObserver = class extends NoopResizeObserver {
      observe(el: Element) { observed.push(el); }
    };
    mockUseDailySnapshots.mockReturnValue({ ...queryResult([]), isLoading: true });
    mockUseTWRR.mockReturnValue(queryResult(mockTWRR));

    const { rerender } = render(<PerformancePage />);
    expect(observed).toHaveLength(0);

    mockUseDailySnapshots.mockReturnValue(queryResult([]));
    rerender(<PerformancePage />);
    expect(observed).toHaveLength(1);
  });

  it('sizes the charts from the measured container, then from ResizeObserver updates', () => {
    let resize: ((entries: any[]) => void) | null = null;
    (globalThis as any).ResizeObserver = class extends NoopResizeObserver {
      constructor(cb: (entries: any[]) => void) { super(); resize = cb; }
    };
    render_([], mockTWRR);
    // getBoundingClientRect is mocked to 800px wide
    expect(within(indexPlot()).getByTestId('chart')).toHaveAttribute('data-width', '800');

    expect(resize).not.toBeNull();
    act(() => resize!([{ contentRect: { width: 900 } }]));
    expect(within(indexPlot()).getByTestId('chart')).toHaveAttribute('data-width', '900');
  });
});
