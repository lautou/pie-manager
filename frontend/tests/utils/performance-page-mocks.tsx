// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared mocks, fixtures and helpers for the PerformancePage.*.test.tsx files.
//
// vi.mock is hoisted per file, so each test file keeps its own vi.mock(...) lines and loads the
// factory bodies from here lazily, e.g.
//   vi.mock('react-router-dom', async () => (await import('../../tests/utils/performance-page-mocks')).routerMock());
// The vi.fn instances below are shared by the factories and the tests of one file: a test file
// and its dynamic import resolve to the same module instance.
//
// The chart mocks render what the page hands to Victory as data attributes, so tests can assert
// on the drawn series (`chart-line`/`chart-area` data-points, data-stroke), the zoom domain
// (`zoom-container` data-zoom-start/end) and the value axis labels (`y-axis` text).
import { vi, expect } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { pfCoreStubs, pfTableStubs } from './patternfly-mocks';
import { queryResult } from './queries-mock';

export const mockUseDailySnapshots = vi.fn();
export const mockUseHoldingsAtDate = vi.fn();
export const mockUseMonthlySnapshots = vi.fn();
export const mockUseDailyWithPools = vi.fn();
export const mockUseTWRR = vi.fn();
export const mockUsePools = vi.fn();

/** Each render of VictoryZoomContainer pushes its onZoomDomainChange here (latest last). */
export const capturedZoomCallbacks: Array<(domain: any) => void> = [];

/** Sample values the value-axis mock formats, rendered as its text joined by '|'. */
export const Y_AXIS_SAMPLES = [100, 500, 1500];

/** 'react-router-dom': portfolio 1. */
export function routerMock() {
  return {
    useParams: () => ({ portfolioId: '1' }),
    useNavigate: () => vi.fn(),
  };
}

/** '@patternfly/react-core': the shared stubs, a Pagination with a Next button, a Spinner
 *  exposing its size, and a Modal with a Close button. */
export function coreMock() {
  return {
    ...pfCoreStubs,
    Pagination: ({ onSetPage, page }: any) => (
      <div data-testid="pagination">
        <button onClick={() => onSetPage(null, page + 1)}>Next</button>
      </div>
    ),
    Spinner: ({ size }: any) => <div data-testid={`spinner-${size || 'xl'}`} />,
    Modal: ({ children, isOpen, onClose }: any) =>
      isOpen ? (
        <div data-testid="modal">
          <button onClick={onClose}>Close</button>
          {children}
        </div>
      ) : null,
    ModalHeader: ({ title }: any) => <div data-testid="modal-title">{title}</div>,
    ModalBody: ({ children }: any) => <>{children}</>,
    ModalVariant: { large: 'large' },
  };
}

/** '@patternfly/react-table'. */
export function tableMock() {
  return pfTableStubs;
}

const seriesValues = (data: { y: number }[] | undefined) => (data ?? []).map((d) => d.y).join(',');

/** '@patternfly/react-charts/victory': charts that expose their data as attributes. */
export function chartsMock() {
  return {
    Chart: ({ children, containerComponent, ariaDesc, width }: any) => (
      <div data-testid="chart" data-aria={ariaDesc} data-width={String(width)}>
        {containerComponent ?? null}
        {children}
      </div>
    ),
    ChartArea: ({ data }: any) => <div data-testid="chart-area" data-points={seriesValues(data)} />,
    ChartAxis: ({ tickFormat, dependentAxis }: any) => {
      if (!tickFormat) return null;
      if (dependentAxis) return <div data-testid="y-axis">{Y_AXIS_SAMPLES.map((y) => tickFormat(y)).join('|')}</div>;
      return <div data-testid="x-axis">{String(tickFormat(new Date('2024-06-15')))}</div>;
    },
    ChartGroup: ({ children }: any) => <>{children}</>,
    ChartLine: ({ data, style }: any) => (
      <div data-testid="chart-line" data-points={seriesValues(data)} data-stroke={style?.data?.stroke ?? ''} />
    ),
    ChartThemeColor: { green: 'green', blue: 'blue', multi: 'multi' },
  };
}

/** 'victory-zoom-container': records each callback and renders the zoom domain it was given. */
export function zoomContainerMock() {
  return {
    VictoryZoomContainer: ({ onZoomDomainChange, zoomDomain }: any) => {
      capturedZoomCallbacks.push(onZoomDomainChange);
      return (
        <div
          data-testid="zoom-container"
          data-zoom-start={zoomDomain?.x ? zoomDomain.x[0].toISOString() : ''}
          data-zoom-end={zoomDomain?.x ? zoomDomain.x[1].toISOString() : ''}
        />
      );
    },
  };
}

/** '../utils/format': the real module with deterministic formatters. */
export function formatMock(original: Record<string, unknown>) {
  return {
    ...original,
    formatUnitPrice: (v: number, c?: string) => `${v} ${c}`,
    dateToLocalStr: (d?: Date) => d ? `${d.getFullYear()}-01-01` : '2026-01-01',
    localDateStr: (_offset?: number) => '2026-01-01',
    formatEUR: (val: number) => `${val.toFixed(2)} €`,
    formatPct1: (val: number) => `${val.toFixed(1)} %`,
  };
}

/** '../api/queries': the hooks PerformancePage reads, driven by the mockUse* functions above. */
export function queriesMock() {
  return {
    useDailySnapshots: (...args: any[]) => mockUseDailySnapshots(...args),
    useHoldingsAtDate: (...args: any[]) => mockUseHoldingsAtDate(...args),
    useMonthlySnapshots: (...args: any[]) => mockUseMonthlySnapshots(...args),
    useDailyWithPools: (...args: any[]) => mockUseDailyWithPools(...args),
    useTWRR: (...args: any[]) => mockUseTWRR(...args),
    usePools: (...args: any[]) => mockUsePools(...args),
    useEtfComposition: () => queryResult(undefined),
  };
}

/** A ResizeObserver that does nothing (jsdom has none). */
export class NoopResizeObserver {
  observe(_el: Element) {}
  unobserve() {}
  disconnect() {}
}

// ── Fixtures ──────────────────────────────────────────────────────────────

type TwrrPoint = { date: string; index: number };
export interface TwrrFixture {
  total: TwrrPoint[];
  offensive: TwrrPoint[];
  defensive: TwrrPoint[];
  pools: Record<string, TwrrPoint[]>;
  positions: Record<string, TwrrPoint[]>;
}

/** A TWRR response with every series empty, overridden by `parts`. */
export function twrr(parts: Partial<TwrrFixture> = {}): TwrrFixture {
  return { total: [], offensive: [], defensive: [], pools: {}, positions: {}, ...parts };
}

// Dates within the default 1Y zoom window: the rebase reference is the first point inside it
// (2025-06-01, index 120), so the 1Y TWRR is 130/120 - 1 = +8.33 %.
export const mockTWRR = twrr({
  total: [
    { date: '2024-01-01', index: 100 },
    { date: '2025-06-01', index: 120 },
    { date: '2026-05-18', index: 130 },
  ],
  offensive: [{ date: '2025-06-01', index: 120 }, { date: '2026-05-18', index: 125 }],
  defensive: [{ date: '2025-06-01', index: 100 }, { date: '2026-05-18', index: 105 }],
  pools: { Asie: [{ date: '2025-06-01', index: 100 }, { date: '2026-05-18', index: 110 }] },
  positions: { AAPL: [{ date: '2025-06-01', index: 100 }, { date: '2026-05-18', index: 112 }] },
});

export const mockDailySnapshots = [
  snapshot(1, '2024-01-01', 10000),
  snapshot(2, '2024-06-01', 11000),
];

/** A daily snapshot of portfolio 1 split evenly between the two strategies. */
export function snapshot(id: number, date: string, total: number) {
  return { id, portfolio_id: 1, date, total_eur: total, offensive_eur: total / 2, defensive_eur: total / 2 };
}

/** ISO date (YYYY-MM-DD) `months` months before today. */
export function monthsAgo(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}

/** Two dates inside the default 1Y window: 6 months and 1 month ago. */
export const recentDates = (): [string, string] => [monthsAgo(6), monthsAgo(1)];

/** A two-point series from `d1` (index 100) to `d2` (index `end`). */
export const series2 = (d1: string, d2: string, end: number): TwrrPoint[] =>
  [{ date: d1, index: 100 }, { date: d2, index: end }];

// ── Setup and helpers ─────────────────────────────────────────────────────

/** The beforeEach of every PerformancePage test. */
export function resetPerformanceMocks() {
  vi.clearAllMocks();
  (globalThis as any).ResizeObserver = NoopResizeObserver;
  capturedZoomCallbacks.length = 0;
  mockUseDailyWithPools.mockReturnValue({ data: [] });
  mockUseHoldingsAtDate.mockReturnValue(queryResult(undefined));
  mockUseMonthlySnapshots.mockReturnValue(queryResult([]));
  mockUsePools.mockReturnValue(queryResult([]));
}

/** Makes every element 800px wide (left edge at 0), so brush drags map to dates. */
export function mockChartRect() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 800, height: 400, top: 0, left: 0, bottom: 400, right: 800, x: 0, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

/** Sets the daily snapshots and TWRR the page loads. */
export function givenData(daily: unknown, twrrData: unknown) {
  mockUseDailySnapshots.mockReturnValue(queryResult(daily));
  mockUseTWRR.mockReturnValue(queryResult(twrrData));
}

/** Renders the page with `daily` and `twrrData` loaded; returns a userEvent instance. */
export function renderPerformance(PerformancePage: React.ComponentType, daily: unknown = [], twrrData: unknown = mockTWRR) {
  givenData(daily, twrrData);
  const user = userEvent.setup({ delay: null });
  render(<PerformancePage />);
  return user;
}

/** The chart plot areas: the index chart's first, then the wealth chart's (when it has data). */
export function chartPlots(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.chart-plot'));
}

/** The index chart's plot area. */
export function indexPlot(): HTMLElement {
  const plot = chartPlots()[0];
  expect(plot).toBeInTheDocument();
  return plot;
}

/** The wealth chart's plot area (the one drawing a ChartArea). */
export function patrimoinePlot(): HTMLElement {
  const plot = chartPlots().find((p) => within(p).queryByTestId('chart-area'));
  expect(plot).toBeInTheDocument();
  return plot!;
}

/** The zoom domain currently applied to the chart in `plot`, as ISO strings ('' when none). */
export function zoomOf(plot: HTMLElement): { start: string; end: string } {
  const container = within(plot).getByTestId('zoom-container');
  return { start: container.dataset.zoomStart!, end: container.dataset.zoomEnd! };
}

/** The values of each line drawn in `plot`, in draw order. */
export function linePoints(plot: HTMLElement): string[] {
  return within(plot).queryAllByTestId('chart-line').map((l) => l.dataset.points!);
}

/** Drags a brush across `plot` from `fromX` to `toX` (px) and releases it. */
export function dragBrush(plot: HTMLElement, fromX: number, toX: number) {
  fireEvent.mouseDown(plot, { clientX: fromX, clientY: 50 });
  fireEvent.mouseMove(plot, { clientX: toX, clientY: 50 });
  fireEvent.mouseUp(plot);
}

/** The brush rectangle drawn over a chart while dragging, if any. */
export const brushOverlay = (plot: HTMLElement) => plot.querySelector('.chart-zoom-brush');

/** Every "↺ Réinitialiser zoom" button on the page. */
export const resetZoomButtons = () => screen.queryAllByRole('button', { name: '↺ Réinitialiser zoom' });

/** Calls the most recent zoom container callback with `domain`, inside act(). */
export async function fireZoomDomainChange(domain: unknown) {
  expect(capturedZoomCallbacks.length).toBeGreaterThan(0);
  const cb = capturedZoomCallbacks[capturedZoomCallbacks.length - 1];
  await act(async () => { cb(domain); });
}

/** Clicks the daily snapshot row of `date` and returns the opened holdings modal. */
export async function openSnapshot(user: ReturnType<typeof userEvent.setup>, date: string): Promise<HTMLElement> {
  const row = screen.getAllByRole('row').find((r) => r.textContent?.includes(date));
  expect(row).toBeInTheDocument();
  await user.click(row!);
  return screen.getByTestId('modal');
}

/** The series legend buttons of the index chart, by label. */
export const legendButton = (label: string) => screen.getByRole('button', { name: label });

/** Whether a legend button is in its hidden state. */
export const isLegendHidden = (label: string) => legendButton(label).classList.contains('chart-legend-btn--hidden');

/** The "↺ Tout afficher" legend button, or null. */
export const showAllButton = () => screen.queryByRole('button', { name: '↺ Tout afficher' });
