// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure computations behind the Performance page: period returns, the time-scale presets, the
// TWRR index series rebased to the zoom window, the downsampled wealth series and the
// historical holdings grouped by pool. No React, no I/O.
import type { TWRRData, TWRRPoint } from '../../api/queries';
import type { DailySnapshot, Holding } from '../../types';
import { clampZoomRange, timeAxisStyle } from '../../utils/chartZoom';
import { dateToLocalStr } from '../../utils/format';
import { HOLDING_COLORS } from '../../theme/chartPalette';

export const PERIODS = ['1M', '3M', '1Y', 'YTD', '5Y', '10Y', 'MAX'] as const;
export type Period = typeof PERIODS[number];

export type ZoomDomain = { x?: [Date, Date]; y?: [number, number] };

export const MIN_ZOOM_INDEX_MS = 60 * 86_400_000;
export const MIN_ZOOM_PATRIMOINE_MS = 7 * 86_400_000;
export const CHART_PADDING_LEFT = 50;

/** The initial zoom of both charts: the last year, computed once when the page module loads. */
export const defaultScale = (() => { const e = new Date(); const s = new Date(e); s.setFullYear(s.getFullYear()-1); return { x: [s, e] as [Date,Date] }; })();

/** Start of `period` counted back from `refDate`, or null for MAX (the whole history). */
export function periodStart(period: Period, refDate: Date): Date | null {
  const d = new Date(refDate);
  switch (period) {
    case '1M': d.setMonth(d.getMonth() - 1); return d;
    case '3M': d.setMonth(d.getMonth() - 3); return d;
    case '1Y': d.setFullYear(d.getFullYear() - 1); return d;
    case 'YTD': return new Date(refDate.getFullYear(), 0, 1);
    case '5Y': d.setFullYear(d.getFullYear() - 5); return d;
    case '10Y': d.setFullYear(d.getFullYear() - 10); return d;
    case 'MAX': return null;
  }
}

/** TWRR over `period`, in %, or null when the history doesn't cover it. */
export function twrrPct(total: TWRRPoint[], period: Period): number | null {
  if (total.length < 2) return null;
  const end = total[total.length - 1];
  const endDate = new Date(end.date);
  const start = periodStart(period, endDate);
  let startPt: TWRRPoint;
  if (!start) {
    startPt = total[0];
  } else {
    const startStr = dateToLocalStr(start);
    // If oldest data point is more recent than the requested period → not enough history
    if (total[0].date > startStr) return null;
    const found = total.find((p) => p.date >= startStr);
    if (!found || found === end) return null;
    startPt = found;
  }
  if (startPt.index === 0) return null;
  return (end.index / startPt.index - 1) * 100;
}

function patrimoineRef(sorted: DailySnapshot[], period: Period): number | null {
  if (sorted.length < 2) return null;
  const last = sorted[sorted.length - 1];
  const start = periodStart(period, new Date(last.date));
  if (!start) return sorted[0].total_eur;
  const startStr = start.toISOString().slice(0, 10);
  const found = [...sorted].reverse().find((s) => s.date <= startStr);
  return found && found.total_eur !== 0 ? found.total_eur : null;
}

/** Change of the wealth value over `period`, in %; null from a zero start (MAX on a portfolio that began empty). */
export function patrimoinePct(sorted: DailySnapshot[], period: Period): number | null {
  const ref = patrimoineRef(sorted, period);
  if (!ref || sorted.length < 2) return null;
  return (sorted[sorted.length - 1].total_eur / ref - 1) * 100;
}

/** Change of the wealth value over `period`, in EUR. */
export function patrimoineAbsChange(sorted: DailySnapshot[], period: Period): number | null {
  const ref = patrimoineRef(sorted, period);
  if (ref === null || sorted.length < 2) return null;
  return sorted[sorted.length - 1].total_eur - ref;
}

/** The date range a time-scale preset zooms both charts to, ending today; undefined for MAX. */
export function scaleToDateRange(scale: string): { x: [Date, Date] } | undefined {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start: Date;
  switch (scale) {
    case '1M':  start = new Date(end); start.setMonth(start.getMonth() - 1); break;
    case '3M':  start = new Date(end); start.setMonth(start.getMonth() - 3); break;
    case 'YTD': start = new Date(end.getFullYear(), 0, 1); break;
    case '5Y':  start = new Date(end); start.setFullYear(start.getFullYear() - 5); break;
    case '10Y': start = new Date(end); start.setFullYear(start.getFullYear() - 10); break;
    case 'MAX': return undefined;
    default:    start = new Date(end); start.setFullYear(start.getFullYear() - 1); // '1Y' + any unknown
  }
  return { x: [start, end] };
}

// Adaptive date format: full date (YYYY-MM-DD) when zoomed < 90 days, month otherwise
export const makeAxisStyle = (zoomDom?: { x?: [Date, Date] }) => ({
  scale: 'time' as const,
  ...timeAxisStyle(zoomDom?.x),
});

export const clampZoom = (domain: ZoomDomain, minMs: number) => {
  if (!domain.x) return domain;
  return { ...domain, x: clampZoomRange(domain.x, minMs) };
};

type Point = { x: Date; y: number };

/** Rebases a series to 100 at the first point inside the zoom window (or its first point). */
export function rebaseToZoom(raw: Point[], zoomStart: Date | undefined): Point[] {
  if (!raw.length) return raw;
  const refPt = zoomStart
    ? (raw.find((p) => p.x >= zoomStart) ?? raw[0])
    : raw[0];
  // raw is non-empty here, so refPt (a found point or raw[0]) is always set.
  const ref = refPt.y;
  if (!ref) return raw;
  return raw.map((p) => ({ ...p, y: Math.round((p.y / ref) * 10000) / 100 }));
}

const twrrToSeries = (pts: TWRRPoint[], zoomStart: Date | undefined) =>
  rebaseToZoom(pts.map((p) => ({ x: new Date(p.date), y: p.index })), zoomStart);

/** Names whose series has at least one point, inside the zoom window when there is one. */
function namesWithDataInZoom(
  names: string[], seriesByName: Record<string, Point[]>, zoom: ZoomDomain | undefined,
): string[] {
  return names.filter((name) => {
    const series = seriesByName[name];
    if (!series.length) return false;
    if (!zoom?.x) return true;
    const [zS, zE] = zoom.x;
    return series.some((d) => d.x >= zS && d.x <= zE);
  });
}

export interface IndexChartSeries {
  totalIndexData: Point[];
  offIndexData: Point[];
  defIndexData: Point[];
  poolSeriesData: Record<string, (Point & { name: string })[]>;
  activePools: string[];
  positionSeriesData: Record<string, (Point & { ticker: string })[]>;
  positionColorMap: Record<string, string>;
  activePositionTickers: string[];
}

/** Every TWRR index series of the index chart, rebased to 100 at the start of the zoom window. */
export function buildIndexChartSeries(twrr: TWRRData | undefined, zoom: ZoomDomain | undefined): IndexChartSeries {
  const zStart = zoom?.x?.[0];

  const poolNames = Object.keys(twrr?.pools ?? {});
  const poolSeriesData: IndexChartSeries['poolSeriesData'] = {};
  for (const [name, pts] of Object.entries(twrr?.pools ?? {})) {
    poolSeriesData[name] = twrrToSeries(pts, zStart).map((p) => ({ ...p, name }));
  }

  const positionNames = Object.keys(twrr?.positions ?? {});
  const positionSeriesData: IndexChartSeries['positionSeriesData'] = {};
  for (const [name, pts] of Object.entries(twrr?.positions ?? {})) {
    positionSeriesData[name] = twrrToSeries(pts, zStart).map((p) => ({ ...p, ticker: name }));
  }

  const positionColorMap: Record<string, string> = {};
  positionNames.forEach((name, i) => {
    positionColorMap[name] = HOLDING_COLORS[i % HOLDING_COLORS.length];
  });

  return {
    totalIndexData: twrrToSeries(twrr?.total ?? [], zStart),
    offIndexData: twrrToSeries(twrr?.offensive ?? [], zStart),
    defIndexData: twrrToSeries(twrr?.defensive ?? [], zStart),
    poolSeriesData,
    // poolSeriesData has an entry for every name in poolNames (both come from twrr.pools).
    activePools: namesWithDataInZoom(poolNames, poolSeriesData, zoom),
    positionSeriesData,
    positionColorMap,
    // positionSeriesData has an entry for every name in positionNames (both come from twrr.positions).
    activePositionTickers: namesWithDataInZoom(positionNames, positionSeriesData, zoom),
  };
}

/** The wealth chart's series: about 150 points of the sorted daily snapshots, always keeping the last. */
export function downsamplePatrimoine(sortedDaily: DailySnapshot[]): Point[] {
  const step = Math.max(1, Math.floor(sortedDaily.length / 150));
  return sortedDaily
    .filter((_, i) => i % step === 0 || i === sortedDaily.length - 1)
    .map((s) => ({ x: new Date(s.date), y: Math.round(s.total_eur) }));
}

/**
 * Holdings grouped by pool (`unassignedLabel` for none), pools sorted by total value
 * descending with the unassigned group last.
 */
export function groupHoldingsByPool(holdings: Holding[], unassignedLabel: string): [string, Holding[]][] {
  const byPool = new Map<string, Holding[]>();
  for (const h of holdings) {
    const key = h.pool_name ?? unassignedLabel;
    if (!byPool.has(key)) byPool.set(key, []);
    byPool.get(key)!.push(h);
  }
  return [...byPool.entries()].sort(([a], [b]) => {
    if (a === unassignedLabel) return 1;
    if (b === unassignedLabel) return -1;
    const totA = byPool.get(a)!.reduce((s, h) => s + h.value_eur, 0);
    const totB = byPool.get(b)!.reduce((s, h) => s + h.value_eur, 0);
    return totB - totA;
  });
}

export const sumValueEur = (holdings: Holding[]) => holdings.reduce((s, h) => s + h.value_eur, 0);
