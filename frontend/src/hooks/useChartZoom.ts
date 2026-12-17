// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Shared drag-to-zoom brush logic for the hand-rolled time-series charts (IndexChart,
 * PatrimoineChart, RatioIndicatorChart). Each chart keeps its own zoom state, crosshair
 * content and reset semantics; this hook only owns what they genuinely share: turning mouse
 * events into a brush, turning a finished brush into a date range, and ignoring Victory's own
 * zoom-container callback while a brush drag is in progress. See
 * `.claude/rules/chart-zoom.md` for the gotchas this encodes.
 */
import { useCallback, type Dispatch, type MouseEvent, type RefObject, type SetStateAction } from 'react';

/** A brush rectangle being dragged, in pixels relative to the chart's left edge. */
export interface ZoomBrush {
  startX: number;
  endX: number;
  active: boolean;
}

/** A Victory zoom domain on a time x axis. */
export type XYZoomDomain = { x?: [Date, Date]; y?: [number, number] };

/** A visible time range, in epoch milliseconds. */
export type TimeRange = [number, number];

/** A drag narrower than this (in px) is a click, not a zoom. */
export const MIN_BRUSH_PX = 5;

/** Visible range: the zoomed x domain if any, otherwise the given data range. */
export function visibleTimeRange(
  zoomX: [Date, Date] | undefined,
  dataRange: TimeRange | null,
): TimeRange | null {
  return zoomX ? [zoomX[0].getTime(), zoomX[1].getTime()] : dataRange;
}

/** First and last timestamps of a series, or null when it has fewer than `minPoints` points. */
export function seriesTimeRange<T>(
  data: readonly T[],
  timeOf: (item: T) => number,
  minPoints = 2,
): TimeRange | null {
  if (data.length < minPoints) return null;
  return [timeOf(data[0]), timeOf(data[data.length - 1])];
}

/**
 * Timestamp under a pointer at `xPx`, or null when the pointer sits outside the plot area
 * (left of the left padding, right of the right padding, or a collapsed plot).
 */
export function pointerTime(
  xPx: number,
  width: number,
  paddingLeft: number,
  paddingRight: number,
  [minT, maxT]: TimeRange,
): number | null {
  const plotW = width - paddingLeft - paddingRight;
  const relX = xPx - paddingLeft;
  if (relX < 0 || relX > plotW || plotW <= 0) return null;
  return minT + (relX / plotW) * (maxT - minT);
}

/**
 * Time range covered by a finished brush, or null on a collapsed plot. Unlike `pointerTime`,
 * a brush edge inside the padding is extrapolated, not rejected.
 */
export function brushTimeRange(
  brush: ZoomBrush,
  width: number,
  paddingLeft: number,
  paddingRight: number,
  [minT, maxT]: TimeRange,
): TimeRange | null {
  const plotW = width - paddingLeft - paddingRight;
  const leftX = Math.min(brush.startX, brush.endX) - paddingLeft;
  const rightX = Math.max(brush.startX, brush.endX) - paddingLeft;
  if (plotW <= 0) return null;
  const range = maxT - minT;
  return [minT + (leftX / plotW) * range, minT + (rightX / plotW) * range];
}

/** Index of the item nearest to `tMs` (the first one on a tie), or -1 for an empty list. */
export function nearestIndex<T>(items: readonly T[], timeOf: (item: T) => number, tMs: number): number {
  let nearest = -1;
  let minDist = Infinity;
  items.forEach((item, i) => {
    const dist = Math.abs(timeOf(item) - tMs);
    if (dist < minDist) { minDist = dist; nearest = i; }
  });
  return nearest;
}

interface UseChartZoomOptions<B extends ZoomBrush> {
  /** The element the mouse handlers sit on; pixel positions are relative to it. */
  chartRef: RefObject<HTMLDivElement | null>;
  brush: B | null;
  setBrush: Dispatch<SetStateAction<B | null>>;
  /** Builds the brush started at `x` (lets a chart add its own fields, e.g. a chart id). */
  createBrush: (x: number) => B;
  paddingLeft: number;
  paddingRight: number;
  /** Range the brush maps onto; null skips the zoom (no data to map onto). */
  visibleRange: TimeRange | null;
  /** Called with the brushed range once a drag ends wide enough. */
  onBrushZoom: (start: Date, end: Date) => void;
  /** Called by Victory's zoom container, except while a brush drag is active. */
  onContainerZoom?: (domain: XYZoomDomain) => void;
  /** Cancel native text selection on mouse down (needed without a Victory zoom container). */
  preventDefault?: boolean;
}

export function useChartZoom<B extends ZoomBrush>({
  chartRef, brush, setBrush, createBrush,
  paddingLeft, paddingRight, visibleRange,
  onBrushZoom, onContainerZoom, preventDefault = false,
}: UseChartZoomOptions<B>) {
  /** Pointer position relative to the chart, with the chart's width; null before mount. */
  const pointer = useCallback((e: MouseEvent) => {
    const rect = chartRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { xPx: e.clientX - rect.left, width: rect.width };
  }, [chartRef]);

  const startBrush = useCallback((e: MouseEvent) => {
    if (preventDefault) e.preventDefault();
    const p = pointer(e);
    if (!p) return;
    setBrush(createBrush(p.xPx));
  }, [preventDefault, pointer, setBrush, createBrush]);

  /** Extends an active brush to `xPx`; returns whether a brush was active. */
  const dragBrush = useCallback((xPx: number) => {
    if (!brush?.active) return false;
    setBrush((b) => (b ? { ...b, endX: xPx } : null));
    return true;
  }, [brush, setBrush]);

  const endBrush = useCallback(() => {
    if (brush?.active && Math.abs(brush.endX - brush.startX) >= MIN_BRUSH_PX && visibleRange) {
      const rect = chartRef.current?.getBoundingClientRect();
      const zoom = rect && brushTimeRange(brush, rect.width, paddingLeft, paddingRight, visibleRange);
      if (zoom) onBrushZoom(new Date(zoom[0]), new Date(zoom[1]));
    }
    setBrush(null);
  }, [brush, visibleRange, chartRef, paddingLeft, paddingRight, onBrushZoom, setBrush]);

  const cancelBrush = useCallback(() => {
    if (brush?.active) setBrush(null);
  }, [brush, setBrush]);

  const onZoomDomainChange = useCallback((domain: XYZoomDomain) => {
    if (!brush?.active) onContainerZoom?.(domain);
  }, [brush, onContainerZoom]);

  return { pointer, startBrush, dragBrush, endBrush, cancelBrush, onZoomDomainChange };
}
