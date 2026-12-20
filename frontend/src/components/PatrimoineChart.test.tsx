// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PatrimoineChart component
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ComponentProps } from 'react';
import '@testing-library/jest-dom/vitest';

// Polyfills for jsdom
(globalThis as any).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

import { pfCoreStubs } from '../../tests/utils/patternfly-mocks';

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
}));

vi.mock('@patternfly/react-charts/victory', () => ({
  Chart: ({ children, containerComponent, domain, padding }: any) => (
    <div data-testid="chart" data-domain-y={JSON.stringify(domain?.y)} data-padding-left={padding?.left}
      data-padding-right={padding?.right}>
      {containerComponent ?? null}
      {children}
    </div>
  ),
  ChartArea: () => <div data-testid="chart-area" />,
  // The value axis renders a few sample tick labels so the formatter can be checked.
  ChartAxis: ({ tickFormat, dependentAxis }: any) => (dependentAxis
    ? <div data-testid="y-ticks">{[500, 1000, 1500].map((v) => tickFormat(v)).join('|')}</div>
    : null),
  ChartGroup: ({ children }: any) => <>{children}</>,
  ChartThemeColor: { blue: 'blue' },
}));

/** The zoom callback Victory's container was given at the last render. */
let zoomCallback: ((domain: unknown) => void) | undefined;
vi.mock('victory-zoom-container', () => ({
  VictoryZoomContainer: ({ onZoomDomainChange }: any) => {
    zoomCallback = onZoomDomainChange;
    return null;
  },
}));

vi.mock('../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/format')>()),
  formatEUR: (val: number) => `${val.toFixed(2)} €`,
}));

import PatrimoineChart from './PatrimoineChart';
import { scaleToDateRange } from '../utils/periods';
import type { BrushState } from './IndexChart';
import { formatLocaleDate } from '../utils/format';

const JAN = new Date('2024-01-01');
const JUN = new Date('2024-06-01');
/** The range the 1Y time scale (the default props') zooms back to: the real preset, ending today. */
const SCALE_RANGE = scaleToDateRange('1Y');

const patrimoineData = [
  { x: JAN, y: 10000 },
  { x: JUN, y: 11000 },
];

const defaultProps: ComponentProps<typeof PatrimoineChart> = {
  patrimoineData,
  zoomPatrimoine: undefined,
  setZoomPatrimoine: vi.fn(),
  isManuallyZoomed: false,
  setIsManuallyZoomed: vi.fn(),
  brush: null as BrushState,
  setBrush: vi.fn() as any,
  chartWidth: 800,
  timeScale: '1Y',
};

/** Plot geometry under the default 800px-wide container: 50px left and 10px right padding. */
const PLOT_W = 800 - 50 - 10;
/** Date the brush edge at `x` px maps onto across `[from, to]`. */
const dateAt = (x: number, from: Date, to: Date) =>
  new Date(from.getTime() + ((x - 50) / PLOT_W) * (to.getTime() - from.getTime()));

const activeBrush = (startX: number, endX: number): BrushState =>
  ({ startX, endX, active: true, chartId: 'patrimoine' });

const plot = () => document.querySelector('.chart-plot') as HTMLElement;
const crosshairLine = () => screen.queryByTestId('crosshair-line');
const crosshairTooltip = () => screen.queryByTestId('crosshair-tooltip');

/** Renders the chart with fresh spies for the setters; returns them. */
function renderChart(props: Partial<ComponentProps<typeof PatrimoineChart>> = {}) {
  const setters = { setBrush: vi.fn(), setZoomPatrimoine: vi.fn(), setIsManuallyZoomed: vi.fn() };
  render(<PatrimoineChart {...defaultProps} {...setters} {...props} />);
  return setters;
}

function mockRect(width: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width, height: 400, top: 0, left: 0,
    bottom: 400, right: width, x: 0, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('PatrimoineChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    zoomCallback = undefined;
    mockRect(800);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the title, a y domain padded around the data and k€ value ticks', () => {
    renderChart();
    expect(screen.getByText('Évolution du patrimoine (€)')).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId('chart').getAttribute('data-domain-y')!)).toEqual([9500, 11220]);
    expect(screen.getByTestId('y-ticks').textContent!.replace(/[\u00a0\u202f]/g, ' ')).toBe('500 €|1 k €|2 k €');
  });

  it('renders "Aucune donnée disponible." and no chart when patrimoineData is empty', () => {
    renderChart({ patrimoineData: [] });
    expect(screen.getByText('Aucune donnée disponible.')).toBeInTheDocument();
    expect(screen.queryByTestId('chart')).toBeNull();
  });

  it.each([
    [true, true],
    [false, false],
  ])('the reset zoom button is shown when isManuallyZoomed is %s', (zoomed, shown) => {
    renderChart({ isManuallyZoomed: zoomed });
    expect(screen.queryByText(/↺ Réinitialiser zoom/) !== null).toBe(shown);
  });

  it('draws the plot with the padding its pointer math uses (50px left, 10px right)', () => {
    renderChart();
    const chart = screen.getByTestId('chart');
    expect(chart).toHaveAttribute('data-padding-left', '50');
    expect(chart).toHaveAttribute('data-padding-right', '10');
  });

  it('reset zoom goes back to the selected time scale range and clears the manual flag', () => {
    const { setZoomPatrimoine, setIsManuallyZoomed } = renderChart({ isManuallyZoomed: true });
    fireEvent.click(screen.getByText(/↺ Réinitialiser zoom/));
    expect(setZoomPatrimoine).toHaveBeenCalledWith(SCALE_RANGE);
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(false);
  });

  // ── Brush ─────────────────────────────────────────────────────────────────

  it('mouseDown starts a patrimoine brush at the pointer position', () => {
    const { setBrush } = renderChart();
    fireEvent.mouseDown(plot(), { clientX: 100, clientY: 50 });
    expect(setBrush).toHaveBeenCalledWith({ startX: 100, endX: 100, active: true, chartId: 'patrimoine' });
  });

  it('mouseMove extends an active brush to the pointer, keeping a null brush null', () => {
    const updaters: Array<(prev: BrushState) => BrushState> = [];
    const setBrush = vi.fn((updater: any) => { updaters.push(updater); });
    render(<PatrimoineChart {...defaultProps} brush={activeBrush(100, 100)} setBrush={setBrush} />);
    fireEvent.mouseMove(plot(), { clientX: 200, clientY: 50 });
    expect(updaters).toHaveLength(1);
    expect(updaters[0](activeBrush(100, 100))).toEqual(activeBrush(100, 200));
    expect(updaters[0](null)).toBeNull();
  });

  it('mouseMove does not touch the brush when none is active', () => {
    const { setBrush } = renderChart({ brush: null });
    fireEvent.mouseMove(plot(), { clientX: 200, clientY: 50 });
    expect(setBrush).not.toHaveBeenCalled();
  });

  it.each([
    ['no zoom: the full data range', undefined, JAN, JUN],
    ['a zoom: the zoomed range', { x: [new Date('2024-02-01'), new Date('2024-03-01')] as [Date, Date] },
      new Date('2024-02-01'), new Date('2024-03-01')],
  ])('mouseUp after a wide drag zooms onto the brushed part of %s', (_label, zoom, from, to) => {
    const { setBrush, setZoomPatrimoine, setIsManuallyZoomed } = renderChart({
      brush: activeBrush(600, 100), zoomPatrimoine: zoom,
    });
    fireEvent.mouseUp(plot());
    expect(setZoomPatrimoine).toHaveBeenCalledWith({ x: [dateAt(100, from, to), dateAt(600, from, to)] });
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(true);
    expect(setBrush).toHaveBeenCalledWith(null);
  });

  it.each([
    ['no active brush', null, patrimoineData],
    ['a drag narrower than 5px', activeBrush(100, 104), patrimoineData],
    ['fewer than 2 data points', activeBrush(100, 600), [{ x: JAN, y: 10000 }]],
  ])('mouseUp with %s clears the brush without zooming', (_label, brush, data) => {
    const { setBrush, setZoomPatrimoine, setIsManuallyZoomed } = renderChart({ brush, patrimoineData: data });
    fireEvent.mouseUp(plot());
    expect(setBrush).toHaveBeenCalledWith(null);
    expect(setZoomPatrimoine).not.toHaveBeenCalled();
    expect(setIsManuallyZoomed).not.toHaveBeenCalled();
  });

  it('mouseUp on a collapsed plot (width 0) clears the brush without zooming', () => {
    mockRect(0);
    const { setBrush, setZoomPatrimoine } = renderChart({ brush: activeBrush(100, 600) });
    fireEvent.mouseUp(plot());
    expect(setBrush).toHaveBeenCalledWith(null);
    expect(setZoomPatrimoine).not.toHaveBeenCalled();
  });

  it.each([
    ['mouseDown', null, []],
    ['mouseMove', activeBrush(100, 100), []],
    ['mouseUp', activeBrush(100, 600), [[null]]],
  ])('%s before the plot is measured (no bounding rect) never zooms', (event, brush, brushCalls) => {
    const { setBrush, setZoomPatrimoine } = renderChart({ brush });
    plot().getBoundingClientRect = () => null as any;
    fireEvent[event as 'mouseDown' | 'mouseMove' | 'mouseUp'](plot(), { clientX: 200, clientY: 50 });
    expect(setBrush.mock.calls).toEqual(brushCalls);
    expect(setZoomPatrimoine).not.toHaveBeenCalled();
  });

  it.each([
    ['clears an active brush', activeBrush(100, 200), [[null]]],
    ['does nothing without a brush', null, []],
  ])('mouseLeave %s', (_label, brush, calls) => {
    const { setBrush } = renderChart({ brush });
    fireEvent.mouseLeave(plot());
    expect(setBrush.mock.calls).toEqual(calls);
  });

  it('renders the brush overlay only while a patrimoine brush is active', () => {
    renderChart({ brush: activeBrush(100, 200) });
    expect(document.querySelectorAll('.chart-zoom-brush')).toHaveLength(1);
  });

  it('Victory zoom changes apply the clamped domain and mark the chart as manually zoomed', () => {
    const { setZoomPatrimoine, setIsManuallyZoomed } = renderChart();
    expect(zoomCallback).toBeTypeOf('function');
    zoomCallback!({ x: [JAN, JUN] });
    expect(setZoomPatrimoine).toHaveBeenCalledWith({ x: [JAN, JUN] });
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(true);
  });

  it('Victory zoom changes are ignored while a brush drag is active', () => {
    const { setZoomPatrimoine, setIsManuallyZoomed } = renderChart({ brush: activeBrush(100, 200) });
    expect(zoomCallback).toBeTypeOf('function');
    zoomCallback!({ x: [JAN, JUN] });
    expect(setZoomPatrimoine).not.toHaveBeenCalled();
    expect(setIsManuallyZoomed).not.toHaveBeenCalled();
  });

  // ── Crosshair ─────────────────────────────────────────────────────────────

  it.each([
    ['near the left edge shows the first point', 300, JAN, '10000.00 €'],
    ['near the right edge shows the last point', 789, JUN, '11000.00 €'],
  ])('crosshair %s', (_label, clientX, date, value) => {
    renderChart();
    fireEvent.mouseMove(plot(), { clientX, clientY: 100 });
    expect(crosshairLine()).toHaveStyle({ left: `${clientX}px` });
    expect(crosshairTooltip()!.textContent).toBe(`${formatLocaleDate(date)}${value}`);
  });

  it('crosshair maps the pointer onto the zoomed range when a zoom is set', () => {
    // Just inside the plot: without a zoom this is Jan 1; on a late-May zoom it is June.
    renderChart({ zoomPatrimoine: { x: [new Date('2024-05-25'), JUN] } });
    fireEvent.mouseMove(plot(), { clientX: 60, clientY: 100 });
    expect(crosshairTooltip()!.textContent).toBe(`${formatLocaleDate(JUN)}11000.00 €`);
  });

  it('crosshair disappears on mouseLeave', () => {
    renderChart();
    fireEvent.mouseMove(plot(), { clientX: 300, clientY: 100 });
    expect(crosshairLine()).toBeInTheDocument();
    fireEvent.mouseLeave(plot());
    expect(crosshairLine()).toBeNull();
    expect(crosshairTooltip()).toBeNull();
  });

  it.each([
    ['left of the plot area', {}, 10],
    ['right of the plot area', {}, 800],
    ['while a brush is dragged', { brush: activeBrush(100, 200) }, 300],
    ['with fewer than 2 points', { patrimoineData: [{ x: JAN, y: 10000 }] }, 300],
  ])('crosshair stays hidden %s', (_label, props, clientX) => {
    renderChart(props);
    fireEvent.mouseMove(plot(), { clientX, clientY: 100 });
    expect(crosshairLine()).toBeNull();
    expect(crosshairTooltip()).toBeNull();
  });

  it.each([
    ['flips left of the pointer near the right edge', 300, 200, '60px'],
    ['sits right of the pointer elsewhere', 800, 100, '108px'],
  ])('crosshair tooltip %s', (_label, width, clientX, left) => {
    mockRect(width);
    renderChart();
    fireEvent.mouseMove(plot(), { clientX, clientY: 100 });
    expect(crosshairTooltip()).toHaveStyle({ left });
  });
});
