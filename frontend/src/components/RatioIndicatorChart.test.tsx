// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

import { pfCoreStubs } from '../../tests/utils/patternfly-mocks';

// Polyfills for jsdom
(globalThis as any).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

vi.mock('@patternfly/react-core', () => ({ ...pfCoreStubs }));

let capturedDomain: any;
let capturedWidth: any;
vi.mock('@patternfly/react-charts/victory', () => ({
  Chart: ({ children, containerComponent, legendComponent, domain, legendData, width }: any) => {
    capturedDomain = domain;
    capturedWidth = width;
    return (
      <div data-testid="chart">
        {containerComponent ?? null}
        {legendComponent ?? null}
        <div data-testid="legend-names">{(legendData ?? []).map((l: any) => l.name).join('|')}</div>
        {children}
      </div>
    );
  },
  ChartLine: ({ data }: any) => <div data-testid="chart-line" data-points={data?.length ?? 0} />,
  // Each axis renders sample tick labels so its formatter can be checked; the time axis also
  // gets a raw timestamp, the shape Victory sometimes passes instead of a Date.
  ChartAxis: ({ tickFormat, dependentAxis }: any) => (dependentAxis
    ? <div data-testid="y-ticks">{tickFormat(99.6)}</div>
    : <div data-testid="x-ticks">{[new Date(2020, 0, 15), new Date(2020, 0, 15).getTime()].map((d) => tickFormat(d)).join('|')}</div>),
  ChartGroup: ({ children }: any) => <>{children}</>,
  ChartLegend: () => <div data-testid="chart-legend" />,
  ChartThemeColor: { multi: 'multi' },
}));

import RatioIndicatorChart from './RatioIndicatorChart';
import type { RatioIndicator } from '../types';
import { RATIO_COLORS } from '../theme/chartPalette';

/** Hex colour as jsdom serialises it in a style attribute. */
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

const baseData: RatioIndicator = {
  dates: ['2020-01-01', '2020-01-02'],
  ratio: [100.0, 110.0],
  moving_avg: [100.0, 105.0],
  ma_years: 7,
  status: 'above',
  latest_date: '2020-01-02',
  numerator_ticker: '^SPXEW',
  denominator_ticker: 'CL=F',
  numerator_label: 'S&P 500 Equal Weight',
  denominator_label: 'Pétrole (WTI)',
};

const interpretationProps = {
  interpretationAbove: 'Interprétation haut',
  interpretationBelow: 'Interprétation bas',
  defaultDenominatorLabel: 'Pétrole par défaut',
};

const DAY = 86_400_000;
/** Plot geometry under the default 800px-wide container: 60px left and 20px right padding. */
const PLOT_W = 800 - 60 - 20;
/** Time the brush edge at `x` px maps onto across `[from, to]` (epoch ms). */
const timeAt = (x: number, from: number, to: number) => from + ((x - 60) / PLOT_W) * (to - from);
/** The zoom a drag from `x1` to `x2` px produces over `[from, to]`, widened to 30 days if narrower. */
function expectedZoom(x1: number, x2: number, from: number, to: number): [Date, Date] {
  const [s, e] = [timeAt(x1, from, to), timeAt(x2, from, to)];
  if (e - s >= 30 * DAY) return [new Date(s), new Date(e)];
  const center = (s + e) / 2;
  return [new Date(center - 15 * DAY), new Date(center + 15 * DAY)];
}
const T0 = new Date('2020-01-01').getTime();
const T1 = new Date('2020-01-02').getTime();
const tooltipRows = () =>
  Array.from(screen.getByTestId('crosshair-tooltip').querySelectorAll('.chart-crosshair-row'), (r) => r.textContent);
/** Drags the brush across the chart from `x1` to `x2` px and releases it. */
function drag(x1: number, x2: number) {
  const container = getChartContainer();
  fireEvent.mouseDown(container, { clientX: x1 });
  fireEvent.mouseMove(container, { clientX: x2 });
  fireEvent.mouseUp(container);
}

function getChartContainer() {
  return screen.getByTestId('chart').parentElement as HTMLElement;
}

function periodButton(period: string) {
  return screen.getByRole('button', { name: period });
}

describe('RatioIndicatorChart', () => {
  beforeEach(() => {
    capturedDomain = undefined;
    capturedWidth = undefined;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800, height: 320, top: 0, left: 0, bottom: 320, right: 800, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  it('shows a spinner while loading', () => {
    render(<RatioIndicatorChart title="Growth" data={undefined} isLoading aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
  });

  it('shows an empty state when there is no data', () => {
    render(<RatioIndicatorChart title="Growth" data={undefined} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByText(/Aucune donnée/)).toBeInTheDocument();
  });

  it('shows an empty state when dates is an empty array', () => {
    const empty: RatioIndicator = { ...baseData, dates: [], ratio: [], moving_avg: [], status: null, latest_date: null };
    render(<RatioIndicatorChart title="Growth" data={empty} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByText(/Aucune donnée/)).toBeInTheDocument();
  });

  it('renders the chart, the "above" status label, and the interpretation text', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Croissance" belowLabel="Récession" {...interpretationProps} />);
    expect(screen.getByTestId('chart')).toBeInTheDocument();
    expect(screen.getAllByTestId('chart-line')).toHaveLength(2);
    const label = screen.getByTestId('label');
    expect(label).toHaveTextContent('Croissance');
    expect(label).toHaveAttribute('data-color', 'green');
    expect(screen.getByText('Interprétation haut')).toBeInTheDocument();
  });

  it('renders the "below" status label in red with its interpretation', () => {
    const below: RatioIndicator = { ...baseData, status: 'below' };
    render(<RatioIndicatorChart title="Inflation" data={below} isLoading={false} aboveLabel="Désinflation" belowLabel="Inflation" {...interpretationProps} />);
    const label = screen.getByTestId('label');
    expect(label).toHaveTextContent('Inflation');
    expect(label).toHaveAttribute('data-color', 'red');
    expect(screen.getByText('Interprétation bas')).toBeInTheDocument();
  });

  it('renders no status label or interpretation when status is null', () => {
    const noStatus: RatioIndicator = { ...baseData, status: null };
    render(<RatioIndicatorChart title="Growth" data={noStatus} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.queryByTestId('label')).not.toBeInTheDocument();
    expect(screen.queryByText('Interprétation haut')).not.toBeInTheDocument();
    expect(screen.queryByText('Interprétation bas')).not.toBeInTheDocument();
  });

  it('builds the legend from the descriptive labels, not the raw tickers, not a generic label', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByTestId('legend-names').textContent)
      .toBe('S&P 500 Equal Weight / Pétrole (WTI) (base 100)|Moyenne mobile (7 ans)');
  });

  it('without labels, shows the numerator ticker and the translated default denominator name', () => {
    const noLabels: RatioIndicator = { ...baseData, numerator_label: null, denominator_label: null };
    render(<RatioIndicatorChart title="Growth" data={noLabels} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByTestId('legend-names').textContent)
      .toBe('^SPXEW / Pétrole par défaut (base 100)|Moyenne mobile (7 ans)');
  });

  it('picks up the initial container width from getBoundingClientRect', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByTestId('chart')).toBeInTheDocument();
    expect(capturedWidth).toBe(800);
  });

  it('ignores a zero-width initial measurement (e.g. a container not yet laid out) and keeps the default width', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 0, height: 320, top: 0, left: 0, bottom: 320, right: 0, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(capturedWidth).toBe(900);
  });

  it('updates chart width when the ResizeObserver callback fires', () => {
    let capturedCallback: ((entries: any[]) => void) | null = null;
    (globalThis as any).ResizeObserver = class {
      constructor(cb: (entries: any[]) => void) { capturedCallback = cb; }
      observe() { capturedCallback?.([{ contentRect: { width: 950 } }]); }
      unobserve() {}
      disconnect() {}
    };

    try {
      render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
      expect(capturedWidth).toBe(950);
    } finally {
      (globalThis as any).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });

  // ── Brush-drag-to-zoom ──────────────────────────────────────────────────

  it('shows a brush overlay while dragging', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    expect(screen.getByTestId('zoom-brush-overlay')).toBeInTheDocument();
  });

  it('mousedown calls preventDefault so native text selection never highlights axis/legend text mid-drag', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    const event = new MouseEvent('mousedown', { clientX: 100, bubbles: true, cancelable: true });
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');
    act(() => { container.dispatchEvent(event); });
    expect(preventDefaultSpy).toHaveBeenCalled();
  });

  it('completing a drag beyond the 5px threshold zooms in, deselects the active period, and shows the reset button', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseUp(container);

    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('zoom-brush-overlay')).not.toBeInTheDocument();
    // The one-day dataset is narrower than the 30-day minimum, so the zoom is widened around the brush.
    expect(capturedDomain).toEqual({ x: expectedZoom(100, 400, T0, T1) });
    expect(screen.getByText(/Réinitialiser zoom/)).toBeInTheDocument();
  });

  it('the reset-zoom button is hidden while a preset period is active', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.queryByText(/Réinitialiser zoom/)).not.toBeInTheDocument();
    fireEvent.click(periodButton('1Y'));
    expect(screen.queryByText(/Réinitialiser zoom/)).not.toBeInTheDocument();
  });

  it('clicking the reset-zoom button after a manual drag clears the domain and re-selects MAX', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseUp(container);
    expect(capturedDomain).toBeDefined();

    fireEvent.click(screen.getByText(/Réinitialiser zoom/));
    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'true');
    expect(capturedDomain).toBeUndefined();
    expect(screen.queryByText(/Réinitialiser zoom/)).not.toBeInTheDocument();
  });

  it('the reset-zoom button still works once the data has emptied after a manual drag', () => {
    const { rerender } = render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseUp(container);
    const empty: RatioIndicator = { ...baseData, dates: [], ratio: [], moving_avg: [], status: null, latest_date: null };
    rerender(<RatioIndicatorChart title="Growth" data={empty} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByText(/Aucune donnée/)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Réinitialiser zoom/));
    expect(screen.queryByText(/Réinitialiser zoom/)).not.toBeInTheDocument();
  });

  it('a drag under the 5px threshold does not zoom', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 102 });
    fireEvent.mouseUp(container);

    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'true');
    expect(capturedDomain).toBeUndefined();
  });

  it('a completed drag on a collapsed (zero-width) container does not zoom', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 50, height: 320, top: 0, left: 0, bottom: 320, right: 50, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 5 });
    fireEvent.mouseMove(container, { clientX: 45 });
    fireEvent.mouseUp(container);

    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'true');
    expect(capturedDomain).toBeUndefined();
  });

  it('clicking MAX after a manual drag clears the zoom domain and re-selects MAX', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseUp(container);
    expect(capturedDomain).toBeDefined();

    fireEvent.click(periodButton('MAX'));
    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'true');
    expect(capturedDomain).toBeUndefined();
  });

  it('the time axis shows months unzoomed and full dates once zoomed under 90 days; values are whole numbers', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    expect(screen.getByTestId('x-ticks').textContent).toBe('2020-01|2020-01');
    expect(screen.getByTestId('y-ticks').textContent).toBe('100');
    // A small drag, widened to the 30-day minimum zoom window.
    drag(100, 110);
    expect(capturedDomain).toEqual({ x: expectedZoom(100, 110, T0, T1) });
    expect(screen.getByTestId('x-ticks').textContent).toBe('2020-01-15|2020-01-15');
  });

  it('a wide drag on a multi-year dataset zooms without clamping to the 30-day minimum', () => {
    const wideData: RatioIndicator = {
      ...baseData,
      dates: ['2015-01-01', '2025-01-01'],
      ratio: [100.0, 130.0],
      moving_avg: [100.0, 120.0],
    };
    render(<RatioIndicatorChart title="Growth" data={wideData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 700 });
    fireEvent.mouseUp(container);

    expect(capturedDomain).toEqual({
      x: expectedZoom(100, 700, new Date('2015-01-01').getTime(), new Date('2025-01-01').getTime()),
    });
  });

  it('re-zooming while already zoomed uses the current zoom domain as the base range', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseUp(container);
    const [zs, ze] = expectedZoom(100, 400, T0, T1);
    expect(capturedDomain).toEqual({ x: [zs, ze] });

    // Second drag, mapped onto the already-zoomed 30-day domain.
    drag(150, 600);
    expect(capturedDomain).toEqual({ x: expectedZoom(150, 600, zs.getTime(), ze.getTime()) });
  });

  it('mouse leaving the chart while dragging cancels the brush', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseLeave(container);
    expect(screen.queryByTestId('zoom-brush-overlay')).not.toBeInTheDocument();
  });

  it('moving the mouse without an active drag never shows a brush overlay (it updates the hover crosshair instead)', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 400 });
    expect(screen.queryByTestId('zoom-brush-overlay')).not.toBeInTheDocument();
  });

  it('releasing the mouse without a prior mousedown is a no-op', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseUp(container);
    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'true');
    expect(capturedDomain).toBeUndefined();
  });

  // ── Preset period buttons ─────────────────────────────────────────────────

  it('renders all 7 preset period buttons with MAX active by default', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    for (const p of ['1M', '3M', '1Y', 'YTD', '5Y', '10Y', 'MAX']) {
      expect(periodButton(p)).toBeInTheDocument();
    }
    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'true');
    expect(capturedDomain).toBeUndefined();
  });

  it('clicking a preset period zooms to a range anchored on the dataset\'s latest date, not today', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    fireEvent.click(periodButton('1Y'));

    expect(periodButton('1Y')).toHaveAttribute('aria-pressed', 'true');
    expect(periodButton('MAX')).toHaveAttribute('aria-pressed', 'false');
    const [, end] = capturedDomain.x as [Date, Date];
    expect(end.toISOString().slice(0, 10)).toBe(baseData.dates[baseData.dates.length - 1]);
  });

  it('YTD zooms from January 1st of the latest data point\'s year', () => {
    // A range spanning most of the year, so YTD (~5.5 months here) isn't widened by the
    // 30-day minimum-zoom clamp — that would shift `start` earlier than Jan 1st and mask
    // what this test is actually checking.
    const midYearData: RatioIndicator = { ...baseData, dates: ['2020-01-01', '2020-06-15'] };
    render(<RatioIndicatorChart title="Growth" data={midYearData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    fireEvent.click(periodButton('YTD'));

    const [start] = capturedDomain.x as [Date, Date];
    expect(start.getFullYear()).toBe(2020);
    expect(start.getMonth()).toBe(0);
    expect(start.getDate()).toBe(1);
  });

  it.each([
    ['1M', 0, 1],
    ['3M', 0, 3],
    ['1Y', 1, 0],
    ['5Y', 5, 0],
    ['10Y', 10, 0],
  ])('clicking the %s preset zooms back %i years %i months from the latest point and marks it active', (period, years, months) => {
    // Use a decade-spanning dataset so every preset's natural range clears the 30-day clamp.
    const longData: RatioIndicator = { ...baseData, dates: ['2010-01-01', '2020-06-15'] };
    render(<RatioIndicatorChart title="Growth" data={longData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    fireEvent.click(periodButton(period));
    expect(periodButton(period)).toHaveAttribute('aria-pressed', 'true');
    const end = new Date('2020-06-15');
    const [start, zoomEnd] = capturedDomain.x as [Date, Date];
    expect(zoomEnd).toEqual(end);
    // Calendar arithmetic happens in local time, so compare local date parts.
    expect([start.getFullYear(), start.getMonth(), start.getDate()])
      .toEqual([end.getFullYear() - years, end.getMonth() - months, end.getDate()]);
  });

  it('only one preset button is marked active at a time', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    fireEvent.click(periodButton('5Y'));
    for (const p of ['1M', '3M', '1Y', 'YTD', '10Y', 'MAX']) {
      expect(periodButton(p)).toHaveAttribute('aria-pressed', 'false');
    }
    expect(periodButton('5Y')).toHaveAttribute('aria-pressed', 'true');
  });

  it(
    'picks up the real container width even when it only mounts after the loading state ' +
    'clears (regression: an effect with an empty dependency array never re-measures a ref ' +
    'that is null on first render)',
    () => {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 950, height: 320, top: 0, left: 0, bottom: 320, right: 950, x: 0, y: 0,
        toJSON: () => ({}),
      } as DOMRect);
      const { rerender } = render(
        <RatioIndicatorChart title="Growth" data={undefined} isLoading aboveLabel="Up" belowLabel="Down" {...interpretationProps} />
      );
      expect(capturedWidth).toBeUndefined(); // no <Chart> rendered yet — spinner only

      rerender(
        <RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />
      );
      expect(capturedWidth).toBe(950);
    }
  );

  // ── Hover crosshair (mirrors IndexChart.tsx's tooltip) ───────────────────────

  it('hovering shows a crosshair with short series names (no "(base 100)"/"(N ans)") and colored bullets', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    // rect width=800, CHART_PADDING_LEFT=60, right=20 → plotW=720; clientX=780 → relX=720 (== plotW, included) → nearest to the dataset's last point.
    fireEvent.mouseMove(container, { clientX: 780 });

    expect(screen.getByTestId('crosshair-line')).toHaveStyle({ left: '780px' });
    expect(tooltipRows()).toEqual(['S&P 500 Equal Weight / Pétrole (WTI): 110,00', 'Moyenne mobile: 105,00']);
    const bullets = Array.from(screen.getByTestId('crosshair-tooltip').querySelectorAll<HTMLElement>('.chart-crosshair-bullet'));
    expect(bullets.map((b) => b.style.backgroundColor)).toEqual([RATIO_COLORS.ratio, RATIO_COLORS.movingAverage].map(rgb));
  });

  it('a brush drag clears the hover crosshair, so it does not come back once the zoom ends', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 780 });
    expect(screen.getByTestId('crosshair-tooltip')).toBeInTheDocument();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    fireEvent.mouseUp(container);
    // No mouse move since the drag ended: the old crosshair must not reappear.
    expect(screen.queryByTestId('crosshair-tooltip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('crosshair-line')).not.toBeInTheDocument();
  });

  it('hovering near the start of the plot area shows the nearest (first) data point', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 60 }); // relX=0 → nearest to the first point
    expect(tooltipRows()).toEqual(['S&P 500 Equal Weight / Pétrole (WTI): 100,00', 'Moyenne mobile: 100,00']);
  });

  it('hovering left of the plot area (relX < 0) clears the crosshair', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 10 });
    expect(screen.queryByTestId('crosshair-tooltip')).not.toBeInTheDocument();
  });

  it('hovering right of the plot area (relX > plotW) clears the crosshair', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 790 });
    expect(screen.queryByTestId('crosshair-tooltip')).not.toBeInTheDocument();
  });

  it('hovering over a collapsed (zero-width) container clears the crosshair (plotW <= 0)', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 50, height: 320, top: 0, left: 0, bottom: 320, right: 50, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 20 });
    expect(screen.queryByTestId('crosshair-tooltip')).not.toBeInTheDocument();
  });

  it('the crosshair uses the current zoom domain (not the full dataset range) once zoomed', () => {
    const wideData: RatioIndicator = { ...baseData, dates: ['2015-01-01', '2025-01-01'], ratio: [100.0, 130.0], moving_avg: [100.0, 120.0] };
    render(<RatioIndicatorChart title="Growth" data={wideData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    fireEvent.click(periodButton('1Y'));

    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 780 }); // near the right edge of the now-zoomed (1Y) range
    // Both edges of the 1Y window are nearest the dataset's last point; unzoomed, 70px
    // would land nearest the 2015 point instead.
    expect(tooltipRows()).toEqual(['S&P 500 Equal Weight / Pétrole (WTI): 130,00', 'Moyenne mobile: 120,00']);
    fireEvent.mouseMove(container, { clientX: 70 });
    expect(tooltipRows()).toEqual(['S&P 500 Equal Weight / Pétrole (WTI): 130,00', 'Moyenne mobile: 120,00']);
  });

  it('the crosshair is hidden while a brush drag is active', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseDown(container, { clientX: 100 });
    fireEvent.mouseMove(container, { clientX: 400 });
    expect(screen.queryByTestId('crosshair-tooltip')).not.toBeInTheDocument();
  });

  it('mouse leaving the chart clears the crosshair', () => {
    render(<RatioIndicatorChart title="Growth" data={baseData} isLoading={false} aboveLabel="Up" belowLabel="Down" {...interpretationProps} />);
    const container = getChartContainer();
    fireEvent.mouseMove(container, { clientX: 400 });
    expect(screen.getByTestId('crosshair-tooltip')).toBeInTheDocument();
    fireEvent.mouseLeave(container);
    expect(screen.queryByTestId('crosshair-tooltip')).not.toBeInTheDocument();
  });
});
