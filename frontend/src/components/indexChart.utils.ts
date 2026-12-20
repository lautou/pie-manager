// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure logic of the Performance page's index chart (IndexChart.tsx): series visibility, the
// y-axis bounds of each view, and the crosshair rows under the pointer. No React.
import type { ChartCrosshairSeries } from './ChartCrosshair';
import {
  DEFAULT_SERIES_COLOR, STRATEGY_COLORS, TOTAL_SERIES_COLOR,
} from '../theme/chartPalette';

export type IndexView = 'total' | 'strategie' | 'pools' | 'positions';

export type IndexPoint = { x: Date; y: number };

export const OFF_COLOR = STRATEGY_COLORS.offensive;
export const DEF_COLOR = STRATEGY_COLORS.defensive;

// 'Offensif'/'Défensif' stay the internal series keys; only their label is translated.
export const STRATEGY_KEYS = ['Offensif', 'Défensif'] as const;

export const timeOfPoint = (d: { x: Date }) => d.x.getTime();

/** Plot padding, shared by the drawing (IndexChartPlot) and the pointer math (IndexChart). */
export const INDEX_CHART_PADDING = { top: 10, right: 10, bottom: 70, left: 50 } as const;
/** The narrowest range a drag can zoom the index chart to. */
export const MIN_ZOOM_INDEX_MS = 60 * 86_400_000;

/** A null visibility set means "everything shown". */
export const isShown = (visible: Set<string> | null, name: string) => visible === null || visible.has(name);

/**
 * Next visibility set after clicking `name`: from "all shown", show only it; otherwise toggle
 * it, back to "all shown" (null) once nothing is left.
 */
export function toggleSolo(prev: Set<string> | null, name: string): Set<string> | null {
  if (prev === null) return new Set([name]);
  if (prev.has(name)) { const next = new Set(prev); next.delete(name); return next.size === 0 ? null : next; }
  return new Set([...prev, name]);
}

/** The series the index chart draws, and which of them are shown. */
export interface IndexChartData {
  totalIndexData: IndexPoint[];
  offIndexData: IndexPoint[];
  defIndexData: IndexPoint[];
  poolSeriesData: Record<string, IndexPoint[]>;
  holdingSeriesData: Record<string, IndexPoint[]>;
  holdingColorMap: Record<string, string>;
  /** Pool name → its colour (stored, else fallback, see utils/poolColors.ts). */
  poolColorMap: Record<string, string>;
  activePools: string[];
  activeHoldingTickers: string[];
  visiblePools: Set<string> | null;
  visibleStrats: Set<string> | null;
  visibleHoldings: Set<string> | null;
}

/** The colour of pool `name` in `poolColorMap`, or the default series colour. */
export const poolColorOf = (poolColorMap: Record<string, string>, name: string) =>
  poolColorMap[name] ?? DEFAULT_SERIES_COLOR;

/** Min/max of `values`, or 0/150 when there are none. */
export function valueBounds(values: number[]): { min: number; max: number } {
  return {
    min: values.length ? Math.min(...values) : 0,
    max: values.length ? Math.max(...values) : 150,
  };
}

/** The y domain of a chart whose values span `bounds`: always reaching down to at least 95. */
export const yDomainFor = ({ min, max }: { min: number; max: number }): [number, number] =>
  [Math.min(min * 0.97, 95), max * 1.02];

/** Values the total, strategy or pool view spans (none for the positions view). */
export function indexViewValues(view: IndexView, d: IndexChartData): number[] {
  return view === 'total'
    ? d.totalIndexData.map((p) => p.y)
    : view === 'strategie'
    ? [
        ...(isShown(d.visibleStrats, 'Offensif') ? d.offIndexData : []),
        ...(isShown(d.visibleStrats, 'Défensif') ? d.defIndexData : []),
      ].map((p) => p.y)
    : view === 'pools'
    ? Object.entries(d.poolSeriesData)
        .filter(([name]) => d.activePools.includes(name) && isShown(d.visiblePools, name))
        .flatMap(([, data]) => data)
        .map((p) => p.y)
    : [];
}

/** Values the shown positions span (the positions view). */
export function holdingValues(d: IndexChartData): number[] {
  return d.activeHoldingTickers
    .filter((t) => isShown(d.visibleHoldings, t))
    .flatMap((t) => (d.holdingSeriesData[t] ?? []).map((p) => p.y));
}

/**
 * The x range the pointer maps onto, for the brush zoom and the crosshair alike: the total
 * series, or a strategy series when the total one is empty (e.g. in the strategy view).
 */
export const pointerBaseData = (d: IndexChartData) =>
  d.totalIndexData.length ? d.totalIndexData : d.offIndexData.length ? d.offIndexData : d.defIndexData;

type NearestPoint = (data: IndexPoint[]) => IndexPoint | null;

/** One crosshair row per shown series of `view` that has a point near the pointer. */
export function crosshairSeries(
  view: IndexView,
  d: IndexChartData,
  labels: { total: string; strategy: (key: string) => string },
  findNearest: NearestPoint,
): ChartCrosshairSeries[] {
  const series: ChartCrosshairSeries[] = [];

  const addToSeries = (name: string, data: IndexPoint[], color: string) => {
    const pt = findNearest(data);
    if (pt) series.push({ name, value: pt.y, color });
  };

  if (view === 'total') {
    addToSeries(labels.total, d.totalIndexData, TOTAL_SERIES_COLOR);
  } else if (view === 'strategie') {
    if (isShown(d.visibleStrats, 'Offensif')) addToSeries(labels.strategy('Offensif'), d.offIndexData, OFF_COLOR);
    if (isShown(d.visibleStrats, 'Défensif')) addToSeries(labels.strategy('Défensif'), d.defIndexData, DEF_COLOR);
  } else if (view === 'pools') {
    for (const name of d.activePools.filter((n) => isShown(d.visiblePools, n))) {
      addToSeries(name, d.poolSeriesData[name] ?? [], poolColorOf(d.poolColorMap, name));
    }
  } else {
    for (const ticker of d.activeHoldingTickers.filter((t) => isShown(d.visibleHoldings, t))) {
      addToSeries(ticker, d.holdingSeriesData[ticker] ?? [], d.holdingColorMap[ticker] ?? DEFAULT_SERIES_COLOR);
    }
  }
  return series;
}

/** The points the crosshair's hover date is taken from, for the current view. */
export function crosshairPrimaryData(view: IndexView, d: IndexChartData): IndexPoint[] {
  return view === 'total' ? d.totalIndexData
    : view === 'strategie' ? [...d.offIndexData, ...d.defIndexData]
    : view === 'pools' ? d.activePools.flatMap((n) => d.poolSeriesData[n] ?? [])
    : d.activeHoldingTickers.flatMap((t) => d.holdingSeriesData[t] ?? []);
}

/** A legend label for a ticker, cut to 12 characters. */
export const shortTicker = (ticker: string) => ticker.length > 12 ? ticker.slice(0, 12) + '…' : ticker;
