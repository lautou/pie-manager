// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for IndexChart component — view toggles, legend, brush zoom, crosshair/tooltip
 * (with its IndexChartLegend and IndexChartPlot children rendered for real).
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
  Chart: ({ children, containerComponent, ariaDesc, domain, themeColor }: any) => (
    <div data-testid="chart" data-aria-desc={ariaDesc} data-domain-y={JSON.stringify(domain?.y)} data-theme={themeColor}>
      {containerComponent ?? null}
      {children}
    </div>
  ),
  // Each line exposes its stroke and the y values it draws.
  ChartLine: ({ data, style }: any) => (
    <div data-testid="chart-line" data-stroke={style?.data?.stroke ?? ''} data-ys={(data ?? []).map((d: any) => d.y).join(',')} />
  ),
  // The value axis renders sample tick labels so its formatter can be checked.
  ChartAxis: ({ tickFormat, dependentAxis }: any) => (dependentAxis
    ? <div data-testid="y-ticks">{[99.6, 125].map((v) => tickFormat(v)).join('|')}</div>
    : null),
  ChartGroup: ({ children }: any) => <>{children}</>,
  ChartThemeColor: { green: 'green', multi: 'multi' },
}));

/** The zoom callback Victory's container was given at the last render. */
let zoomCallback: ((domain: unknown) => void) | undefined;
vi.mock('victory-zoom-container', () => ({
  VictoryZoomContainer: ({ onZoomDomainChange }: any) => {
    zoomCallback = onZoomDomainChange;
    return null;
  },
}));

import IndexChart from './IndexChart';
import type { BrushState } from './IndexChart';
import { formatLocaleDate } from '../utils/format';
import { DEFAULT_SERIES_COLOR, STRATEGY_COLORS, TOTAL_SERIES_COLOR } from '../theme/chartPalette';

const makeDate = (iso: string) => new Date(iso);
const JAN = makeDate('2024-01-01');
const JUN = makeDate('2024-06-01');
const DEC = makeDate('2024-12-01');

const totalIndexData = [
  { x: JAN, y: 100 },
  { x: JUN, y: 115 },
  { x: DEC, y: 130 },
];
const offIndexData = [
  { x: JAN, y: 100 },
  { x: JUN, y: 120 },
];
const defIndexData = [
  { x: JAN, y: 100 },
  { x: JUN, y: 110 },
];
const poolSeriesData = {
  Asie:    [{ x: JAN, y: 100, name: 'Asie' }, { x: JUN, y: 110, name: 'Asie' }],
  Energie: [{ x: JAN, y: 100, name: 'Energie' }, { x: JUN, y: 105, name: 'Energie' }],
};
const positionSeriesData = {
  'CW8.PA': [{ x: JAN, y: 100, ticker: 'CW8.PA' }, { x: JUN, y: 125, ticker: 'CW8.PA' }],
};
const positionColorMap = { 'CW8.PA': '#0066CC' };
/** Colours the user picked, deliberately unlike the built-in POOL_COLORS fallbacks. */
const poolColorMap = { Asie: '#FF8000', Energie: '#00AA00' };
const SCALE_RANGE = { x: [makeDate('2023-12-01'), DEC] as [Date, Date] };

const clampZoom = (domain: any, _minMs: number) => domain;
const makeAxisStyle = () => ({});
const scaleToDateRange = vi.fn((_s: string) => SCALE_RANGE);

const defaultProps: ComponentProps<typeof IndexChart> = {
  indexView: 'total',
  setIndexView: vi.fn(),
  zoomIndex: undefined,
  setZoomIndex: vi.fn(),
  isManuallyZoomed: false,
  setIsManuallyZoomed: vi.fn(),
  brush: null as BrushState,
  setBrush: vi.fn() as any,
  chartWidth: 800,
  chartContainerRef: { current: null } as any,
  timeScale: '1Y',
  scaleToDateRange,
  totalIndexData,
  offIndexData,
  defIndexData,
  poolSeriesData,
  holdingSeriesData: positionSeriesData,
  holdingColorMap: positionColorMap,
  poolColorMap,
  activePools: ['Asie', 'Energie'],
  activeHoldingTickers: ['CW8.PA'],
  visiblePools: null,
  setVisiblePools: vi.fn() as any,
  visibleStrats: null,
  setVisibleStrats: vi.fn() as any,
  visibleHoldings: null,
  setVisibleHoldings: vi.fn() as any,
  makeAxisStyle,
  clampZoom,
  MIN_ZOOM_INDEX_MS: 60 * 86_400_000,
  CHART_PADDING_LEFT: 50,
};

type Props = Partial<ComponentProps<typeof IndexChart>>;

/** Plot geometry under the default 800px-wide container: 50px left and 10px right padding. */
const PLOT_W = 800 - 50 - 10;
/** Date the brush edge at `x` px maps onto across `[from, to]`. */
const dateAt = (x: number, from: Date, to: Date) =>
  new Date(from.getTime() + ((x - 50) / PLOT_W) * (to.getTime() - from.getTime()));

const activeBrush = (startX: number, endX: number, chartId: 'index' | 'patrimoine' = 'index'): BrushState =>
  ({ startX, endX, active: true, chartId });

const plot = () => document.querySelector('.chart-plot') as HTMLElement;
const crosshairLine = () => screen.queryByTestId('crosshair-line');
const tooltip = () => screen.queryByTestId('crosshair-tooltip');
/** The tooltip's series rows as `name: value` text. */
const tooltipRows = () =>
  Array.from(tooltip()!.querySelectorAll('.chart-crosshair-row'), (r) => r.textContent);
const tooltipBullets = () =>
  Array.from(tooltip()!.querySelectorAll<HTMLElement>('.chart-crosshair-bullet'), (b) => b.style.backgroundColor);
const lines = () => screen.queryAllByTestId('chart-line').map((l) => [l.getAttribute('data-stroke'), l.getAttribute('data-ys')]);
/** Hex colour as jsdom serialises it in a style attribute. */
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** Renders the chart with fresh spies for every setter; returns them. */
function renderChart(props: Props = {}) {
  const setters = {
    setIndexView: vi.fn(), setZoomIndex: vi.fn(), setIsManuallyZoomed: vi.fn(), setBrush: vi.fn(),
    setVisiblePools: vi.fn(), setVisibleStrats: vi.fn(), setVisibleHoldings: vi.fn(),
  };
  render(<IndexChart {...defaultProps} {...setters} {...(props as any)} />);
  return setters;
}

/** Moves the pointer over the plot at `clientX`. */
const hover = (clientX: number) => fireEvent.mouseMove(plot(), { clientX, clientY: 100 });

function mockRect(width: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width, height: 340, top: 0, left: 0,
    bottom: 340, right: width, x: 0, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('IndexChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    zoomCallback = undefined;
    mockRect(800);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── Header and view toggles ───────────────────────────────────────────────

  it('renders the title and the four view toggles with the current view selected', () => {
    renderChart({ indexView: 'pools' });
    expect(screen.getByText('Indice de performance TWRR (base 100)')).toBeInTheDocument();
    const toggles = ['Total', 'Offensif / Défensif', 'Pools', 'Positions'].map((t) => screen.getByTestId(`toggle-${t}`));
    expect(toggles.map((t) => t.getAttribute('data-selected'))).toEqual(['false', 'false', 'true', 'false']);
  });

  it.each([
    ['Total', 'total'],
    ['Offensif / Défensif', 'strategie'],
    ['Pools', 'pools'],
    ['Positions', 'positions'],
  ])('clicking the %s toggle switches to the %s view and resets the zoom to the time scale', (label, view) => {
    const { setIndexView, setZoomIndex, setIsManuallyZoomed } = renderChart();
    fireEvent.click(screen.getByTestId(`toggle-${label}`));
    expect(setIndexView).toHaveBeenCalledWith(view);
    expect(setZoomIndex).toHaveBeenCalledWith(SCALE_RANGE);
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(false);
  });

  it.each([
    [true, true],
    [false, false],
  ])('the reset zoom button is shown when isManuallyZoomed is %s', (zoomed, shown) => {
    renderChart({ isManuallyZoomed: zoomed });
    expect(screen.queryByText(/↺ Réinitialiser zoom/) !== null).toBe(shown);
  });

  it('reset zoom goes back to the selected time scale range and clears the manual flag', () => {
    const { setZoomIndex, setIsManuallyZoomed } = renderChart({ isManuallyZoomed: true });
    fireEvent.click(screen.getByText(/↺ Réinitialiser zoom/));
    expect(scaleToDateRange).toHaveBeenCalledWith('1Y');
    expect(setZoomIndex).toHaveBeenCalledWith(SCALE_RANGE);
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(false);
  });

  it.each([
    ['total', false],
    ['strategie', true],
    ['pools', true],
    ['positions', true],
  ] as const)('the TWRR footnote in the %s view is shown: %s', (indexView, shown) => {
    renderChart({ indexView });
    expect(screen.queryByText(/insensible aux flux externes/) !== null).toBe(shown);
  });

  // ── Plot ──────────────────────────────────────────────────────────────────

  it('the total view draws one green total line with whole-number value ticks', () => {
    renderChart();
    const chart = screen.getByTestId('chart');
    expect(chart.getAttribute('data-aria-desc')).toBe('Indice de performance base 100');
    expect(chart.getAttribute('data-theme')).toBe('green');
    expect(lines()).toEqual([['', '100,115,130']]);
    expect(screen.getByTestId('y-ticks').textContent).toBe('100|125');
  });

  it.each([
    ['strategie', null, [[STRATEGY_COLORS.offensive, '100,120'], [STRATEGY_COLORS.defensive, '100,110']]],
    ['strategie', new Set(['Défensif']), [[STRATEGY_COLORS.defensive, '100,110']]],
    ['strategie', new Set(['Offensif']), [[STRATEGY_COLORS.offensive, '100,120']]],
  ] as const)('the %s view draws one line per shown strategy (%j)', (indexView, visibleStrats, expected) => {
    renderChart({ indexView, visibleStrats: visibleStrats as Set<string> | null });
    expect(lines()).toEqual(expected);
  });

  it('the pools view draws the shown pools in their colour, the default colour for an unknown pool', () => {
    renderChart({
      indexView: 'pools',
      activePools: ['Asie', 'Custom', 'Energie'],
      poolSeriesData: { ...poolSeriesData, Custom: [{ x: JAN, y: 90, name: 'Custom' }] },
      visiblePools: new Set(['Asie', 'Custom']),
    });
    expect(screen.getByTestId('chart').getAttribute('data-aria-desc')).toBe('Indice pools base 100');
    expect(lines()).toEqual([[poolColorMap.Asie, '100,110'], [DEFAULT_SERIES_COLOR, '90']]);
  });

  it('the positions view draws the shown positions in their mapped colour', () => {
    renderChart({ indexView: 'positions' });
    expect(screen.getByTestId('chart').getAttribute('data-aria-desc')).toBe('Indice de performance positions base 100');
    expect(lines()).toEqual([['#0066CC', '100,125']]);
  });

  it.each([
    ['total', { totalIndexData: [] }],
    ['strategie', { offIndexData: [], defIndexData: [] }],
    ['pools', { poolSeriesData: {} }],
    ['positions', { activeHoldingTickers: [] }],
  ] as const)('the %s view draws no chart without data', (indexView, props) => {
    renderChart({ indexView, ...(props as Props) });
    expect(screen.queryByTestId('chart')).toBeNull();
  });

  // ── Legend ────────────────────────────────────────────────────────────────

  it.each([
    ['total', []],
    ['strategie', ['Offensif', 'Défensif']],
    ['pools', ['Asie', 'Energie']],
    ['positions', ['CW8.PA']],
  ] as const)('the %s view legend lists %j', (indexView, labels) => {
    renderChart({ indexView });
    expect(Array.from(document.querySelectorAll('.chart-legend-btn'), (b) => b.textContent)).toEqual(labels);
  });

  it('a position legend label is cut to 12 characters', () => {
    renderChart({
      indexView: 'positions', activeHoldingTickers: ['VERYLONGTICKER.PA'],
      holdingSeriesData: { 'VERYLONGTICKER.PA': positionSeriesData['CW8.PA'] }, holdingColorMap: {},
    });
    expect(document.querySelector('.chart-legend-btn')!.textContent).toBe('VERYLONGTICK…');
  });

  it('a hidden series is greyed out with a "show" title, a shown one offers "hide"', () => {
    renderChart({ indexView: 'pools', visiblePools: new Set(['Asie']) });
    const [asie, energie] = Array.from(document.querySelectorAll<HTMLElement>('.chart-legend-btn'));
    expect(asie).toHaveAttribute('title', 'Masquer');
    expect(asie).not.toHaveClass('chart-legend-btn--hidden');
    expect(energie).toHaveAttribute('title', 'Afficher');
    expect(energie).toHaveClass('chart-legend-btn--hidden');
  });

  it('a pool legend swatch takes the pool colour, the default colour for an unmapped pool', () => {
    renderChart({ indexView: 'pools', activePools: ['Asie', 'Custom'] });
    const swatches = Array.from(document.querySelectorAll<HTMLElement>('.chart-legend-swatch'));
    expect(swatches.map((s) => s.style.backgroundColor)).toEqual([rgb(poolColorMap.Asie), rgb(DEFAULT_SERIES_COLOR)]);
  });

  it.each([
    ['strategie', 'Offensif', 'setVisibleStrats'],
    ['pools', 'Asie', 'setVisiblePools'],
    ['positions', 'CW8.PA', 'setVisibleHoldings'],
  ] as const)('%s view: clicking %s shows it alone, then toggles it within the selection', (indexView, label, setter) => {
    const setters = renderChart({ indexView });
    fireEvent.click(screen.getByText(label));
    const update = setters[setter].mock.calls[0][0] as (prev: Set<string> | null) => Set<string> | null;
    expect(update(null)).toEqual(new Set([label]));
    expect(update(new Set(['other']))).toEqual(new Set(['other', label]));
    expect(update(new Set([label]))).toBeNull();
  });

  it.each([
    ['strategie', { visibleStrats: new Set(['Offensif']) }, 'setVisibleStrats'],
    ['pools', { visiblePools: new Set(['Asie']) }, 'setVisiblePools'],
    ['positions', { visibleHoldings: new Set<string>() }, 'setVisibleHoldings'],
  ] as const)('%s view: "↺ Tout afficher" appears once a series is hidden and shows them all', (indexView, props, setter) => {
    const setters = renderChart({ indexView, ...(props as Props) });
    fireEvent.click(screen.getByText(/↺ Tout afficher/));
    expect(setters[setter]).toHaveBeenCalledWith(null);
  });

  it.each([
    ['nothing is filtered', null],
    ['every series is selected', new Set(['Asie', 'Energie'])],
  ])('"↺ Tout afficher" is hidden when %s', (_label, visiblePools) => {
    renderChart({ indexView: 'pools', visiblePools });
    expect(screen.queryByText(/↺ Tout afficher/)).toBeNull();
  });

  // ── Brush ─────────────────────────────────────────────────────────────────

  it('mouseDown starts an index brush at the pointer position', () => {
    const { setBrush } = renderChart();
    fireEvent.mouseDown(plot(), { clientX: 100, clientY: 50 });
    expect(setBrush).toHaveBeenCalledWith({ startX: 100, endX: 100, active: true, chartId: 'index' });
  });

  it('mouseMove extends an active brush to the pointer, keeping a null brush null', () => {
    const updaters: Array<(prev: BrushState) => BrushState> = [];
    const setBrush = vi.fn((updater: any) => { updaters.push(updater); });
    render(<IndexChart {...defaultProps} brush={activeBrush(100, 100)} setBrush={setBrush} />);
    hover(200);
    expect(updaters).toHaveLength(1);
    expect(updaters[0](activeBrush(100, 100))).toEqual(activeBrush(100, 200));
    expect(updaters[0](null)).toBeNull();
  });

  it.each([
    ['no zoom: the total series range', 'total', {}, JAN, DEC],
    ['no zoom and no total: the offensive series range', 'strategie', { totalIndexData: [] }, JAN, JUN],
    ['no zoom, total or offensive data: the defensive series range', 'strategie',
      { totalIndexData: [], offIndexData: [], defIndexData: [{ x: JAN, y: 100 }, { x: DEC, y: 90 }] }, JAN, DEC],
    ['a zoom: the zoomed range', 'total', { zoomIndex: { x: [JAN, JUN] as [Date, Date] } }, JAN, JUN],
  ] as const)('mouseUp after a wide drag zooms onto the brushed part of %s', (_label, indexView, props, from, to) => {
    const { setBrush, setZoomIndex, setIsManuallyZoomed } = renderChart({
      indexView, brush: activeBrush(600, 100), ...(props as Props),
    });
    fireEvent.mouseUp(plot());
    expect(setZoomIndex).toHaveBeenCalledWith({ x: [dateAt(100, from, to), dateAt(600, from, to)] });
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(true);
    expect(setBrush).toHaveBeenCalledWith(null);
  });

  it.each([
    ['no active brush', null, {}],
    ['a drag narrower than 5px', activeBrush(100, 104), {}],
    ['fewer than 2 data points', activeBrush(100, 600),
      { totalIndexData: [{ x: JAN, y: 100 }], offIndexData: [], defIndexData: [] }],
  ] as const)('mouseUp with %s clears the brush without zooming', (_label, brush, props) => {
    const { setBrush, setZoomIndex, setIsManuallyZoomed } = renderChart({ brush, ...(props as Props) });
    fireEvent.mouseUp(plot());
    expect(setBrush).toHaveBeenCalledWith(null);
    expect(setZoomIndex).not.toHaveBeenCalled();
    expect(setIsManuallyZoomed).not.toHaveBeenCalled();
  });

  it('mouseUp on a collapsed plot (width 0) clears the brush without zooming', () => {
    mockRect(0);
    const { setBrush, setZoomIndex } = renderChart({ brush: activeBrush(100, 600) });
    fireEvent.mouseUp(plot());
    expect(setBrush).toHaveBeenCalledWith(null);
    expect(setZoomIndex).not.toHaveBeenCalled();
  });

  it.each([
    ['mouseDown', null, []],
    ['mouseMove', activeBrush(100, 100), []],
    ['mouseUp', activeBrush(100, 600), [[null]]],
  ] as const)('%s before the plot is measured (no bounding rect) never zooms', (event, brush, brushCalls) => {
    const { setBrush, setZoomIndex } = renderChart({ brush });
    plot().getBoundingClientRect = () => null as any;
    fireEvent[event](plot(), { clientX: 200, clientY: 50 });
    expect(setBrush.mock.calls).toEqual(brushCalls);
    expect(setZoomIndex).not.toHaveBeenCalled();
    expect(crosshairLine()).toBeNull();
  });

  it.each([
    ['clears an active brush', activeBrush(100, 200), [[null]]],
    ['does nothing without a brush', null, []],
  ])('mouseLeave %s', (_label, brush, calls) => {
    const { setBrush } = renderChart({ brush });
    fireEvent.mouseLeave(plot());
    expect(setBrush.mock.calls).toEqual(calls);
  });

  it.each([
    ['index', 1],
    ['patrimoine', 0],
  ] as const)('an active %s brush draws %i overlay on this chart', (chartId, count) => {
    renderChart({ brush: activeBrush(100, 200, chartId) });
    expect(document.querySelectorAll('.chart-zoom-brush')).toHaveLength(count);
  });

  it('Victory zoom changes apply the clamped domain and mark the chart as manually zoomed', () => {
    const { setZoomIndex, setIsManuallyZoomed } = renderChart();
    expect(zoomCallback).toBeTypeOf('function');
    zoomCallback!({ x: [JAN, JUN] });
    expect(setZoomIndex).toHaveBeenCalledWith({ x: [JAN, JUN] });
    expect(setIsManuallyZoomed).toHaveBeenCalledWith(true);
  });

  it('Victory zoom changes are ignored while a brush drag is active', () => {
    const { setZoomIndex, setIsManuallyZoomed } = renderChart({ brush: activeBrush(100, 200) });
    expect(zoomCallback).toBeTypeOf('function');
    zoomCallback!({ x: [JAN, JUN] });
    expect(setZoomIndex).not.toHaveBeenCalled();
    expect(setIsManuallyZoomed).not.toHaveBeenCalled();
  });

  // ── Crosshair ─────────────────────────────────────────────────────────────

  it.each([
    ['total, left edge', 'total', {}, 60, JAN, ['Total: 100.00'], [TOTAL_SERIES_COLOR]],
    ['total, middle', 'total', {}, 300, JUN, ['Total: 115.00'], [TOTAL_SERIES_COLOR]],
    ['strategies', 'strategie', {}, 300, JUN, ['Offensif: 120.00', 'Défensif: 110.00'],
      [STRATEGY_COLORS.offensive, STRATEGY_COLORS.defensive]],
    ['strategies, Défensif hidden', 'strategie', { visibleStrats: new Set(['Offensif']) }, 300, JUN,
      ['Offensif: 120.00'], [STRATEGY_COLORS.offensive]],
    ['strategies, no offensive data', 'strategie', { offIndexData: [] }, 300, JUN,
      ['Défensif: 110.00'], [STRATEGY_COLORS.defensive]],
    ['pools', 'pools', {}, 300, JUN, ['Asie: 110.00', 'Energie: 105.00'], [poolColorMap.Asie, poolColorMap.Energie]],
    ['pools, Energie hidden', 'pools', { visiblePools: new Set(['Asie']) }, 300, JUN, ['Asie: 110.00'], [poolColorMap.Asie]],
    ['pools, unknown pool colour', 'pools', {
      activePools: ['CustomPool'],
      poolSeriesData: { CustomPool: [{ x: JAN, y: 100, name: 'CustomPool' }, { x: JUN, y: 110, name: 'CustomPool' }] },
    }, 300, JUN, ['CustomPool: 110.00'], [DEFAULT_SERIES_COLOR]],
    ['positions', 'positions', {}, 300, JUN, ['CW8.PA: 125.00'], ['#0066CC']],
    ['positions, unmapped colour', 'positions', { holdingColorMap: {} }, 300, JUN, ['CW8.PA: 125.00'], [DEFAULT_SERIES_COLOR]],
    ['a zoomed total', 'total', { zoomIndex: { x: [makeDate('2024-11-20'), DEC] as [Date, Date] } }, 60, DEC,
      ['Total: 130.00'], [TOTAL_SERIES_COLOR]],
  ] as const)('crosshair over %s shows the nearest date and series values', (_label, indexView, props, clientX, date, rows, colors) => {
    renderChart({ indexView, ...(props as Props) });
    hover(clientX);
    expect(crosshairLine()).toHaveStyle({ left: `${clientX}px` });
    expect(tooltip()!.querySelector('.chart-crosshair-date')!.textContent).toBe(formatLocaleDate(date));
    expect(tooltipRows()).toEqual(rows);
    expect(tooltipBullets()).toEqual(colors.map(rgb));
  });

  it('a shown crosshair is hidden as soon as a brush drag becomes active', () => {
    const { rerender } = render(<IndexChart {...defaultProps} />);
    hover(300);
    expect(crosshairLine()).toBeInTheDocument();
    rerender(<IndexChart {...defaultProps} brush={activeBrush(100, 200)} />);
    expect(crosshairLine()).toBeNull();
    expect(tooltip()).toBeNull();
  });

  it('crosshair disappears on mouseLeave', () => {
    renderChart();
    hover(300);
    expect(crosshairLine()).toBeInTheDocument();
    fireEvent.mouseLeave(plot());
    expect(crosshairLine()).toBeNull();
    expect(tooltip()).toBeNull();
  });

  it.each([
    ['left of the plot area', 'total', {}, 10],
    ['right of the plot area', 'total', {}, 800],
    ['while a brush is dragged', 'total', { brush: activeBrush(100, 200) }, 300],
    ['with every strategy hidden', 'strategie', { visibleStrats: new Set<string>() }, 300],
    ['with both strategy series empty', 'strategie', { offIndexData: [], defIndexData: [] }, 300],
    ['with every position hidden', 'positions', { visibleHoldings: new Set<string>() }, 300],
    ['with fewer than 2 points and no zoom', 'total',
      { totalIndexData: [{ x: JAN, y: 100 }], offIndexData: [], defIndexData: [] }, 300],
    ['with no total point under a zoom', 'total', { totalIndexData: [], zoomIndex: { x: [JAN, DEC] as [Date, Date] } }, 300],
    ['with no total point, strategies giving the range', 'total', { totalIndexData: [] }, 300],
    ['with an empty pool series', 'pools', { poolSeriesData: { Asie: [] }, activePools: ['Asie'] }, 300],
    ['with a pool missing from the series', 'pools',
      { activePools: ['Custom'], poolSeriesData: {}, zoomIndex: { x: [JAN, DEC] as [Date, Date] } }, 300],
    ['with a position missing from the series', 'positions',
      { activeHoldingTickers: ['UNKNOWN'], holdingSeriesData: {}, zoomIndex: { x: [JAN, DEC] as [Date, Date] } }, 300],
  ] as const)('crosshair stays hidden %s', (_label, indexView, props, clientX) => {
    renderChart({ indexView, ...(props as Props) });
    hover(clientX);
    expect(crosshairLine()).toBeNull();
    expect(tooltip()).toBeNull();
  });

  it.each([
    ['flips left of the pointer near the right edge', 300, 200, '40px'],
    ['sits right of the pointer elsewhere', 800, 300, '308px'],
  ])('crosshair tooltip %s', (_label, width, clientX, left) => {
    mockRect(width);
    renderChart();
    hover(clientX);
    expect(tooltip()).toHaveStyle({ left });
  });
});
