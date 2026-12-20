// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Shared hover-crosshair tooltip for custom time-series charts (drag-to-zoom + a vertical
 * dashed guide line + a compact dark tooltip: date header, then one colored-bullet row per
 * series). Extracted from IndexChart.tsx so every chart renders the exact same tooltip style
 * instead of falling back to Victory's default flyout (verbose legend names, no bullets, no
 * date) — see .claude/rules/chart-zoom.md's "Custom drag-to-zoom chart checklist".
 */
import { formatLocaleDate, formatNumber } from '../utils/format';
import './charts.css';

export interface ChartCrosshairSeries {
  name: string;
  value: number;
  color: string;
}

export type ChartCrosshairState = {
  xPx: number;
  date: Date;
  series: ChartCrosshairSeries[];
  containerWidth: number;
} | null;

interface ChartCrosshairProps {
  crosshair: ChartCrosshairState;
}

export default function ChartCrosshair({ crosshair }: ChartCrosshairProps) {
  if (!crosshair) return null;

  return (
    <>
      <div
        data-testid="crosshair-line"
        className="chart-crosshair-line"
        style={{ left: crosshair.xPx }}
      />
      <div
        data-testid="crosshair-tooltip"
        className="chart-crosshair-tooltip"
        style={{
          left: crosshair.xPx + 8 > crosshair.containerWidth - 160
            ? crosshair.xPx - 160
            : crosshair.xPx + 8,
        }}
      >
        <div className="chart-crosshair-date">
          {formatLocaleDate(crosshair.date)}
        </div>
        {crosshair.series.map((s) => (
          <div key={s.name} className="chart-crosshair-row">
            <span className="chart-crosshair-bullet" style={{ backgroundColor: s.color }} />
            <span>{s.name}: </span>
            <span className="chart-bold">{formatNumber(s.value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
        ))}
      </div>
    </>
  );
}
