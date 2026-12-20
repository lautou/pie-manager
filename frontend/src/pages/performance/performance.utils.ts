// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure computations behind the Performance page: period returns (the presets themselves are in
// utils/periods.ts), the TWRR index series rebased to the zoom window, the downsampled wealth series and the
// historical holdings grouped by pool. No React, no I/O.
import type { TWRRData, TWRRPoint } from '../../api/queries';
import type { DailySnapshot, Holding } from '../../types';
import type { ZoomDomain } from '../../utils/chartZoom';
import { dateToLocalStr } from '../../utils/format';
import { parseLocalDate, periodStart, type Period } from '../../utils/periods';
import { HOLDING_COLORS } from '../../theme/chartPalette';

/** TWRR over `period`, in %, or null when the history doesn't cover it. */
export function twrrPct(total: TWRRPoint[], period: Period): number | null {
  if (total.length < 2) return null;
  const end = total[total.length - 1];
  const start = periodStart(period, parseLocalDate(end.date));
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
  const start = periodStart(period, parseLocalDate(last.date));
  if (!start) return sorted[0].total_eur;
  const startStr = dateToLocalStr(start);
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
  rebaseToZoom(pts.map((p) => ({ x: parseLocalDate(p.date), y: p.index })), zoomStart);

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
    .map((s) => ({ x: parseLocalDate(s.date), y: Math.round(s.total_eur) }));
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
