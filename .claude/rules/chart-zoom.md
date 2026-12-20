---
paths:
  - "frontend/src/components/*Chart*.tsx"
  - "frontend/src/utils/chartZoom.ts"
  - "frontend/src/utils/periods.ts"
  - "frontend/src/hooks/useChartZoom.ts"
  - "frontend/src/pages/PerformancePage.tsx"
  - "frontend/src/pages/performance/**"
  - "frontend/src/components/indexChart.utils.ts"
  - "frontend/src/components/ChartZoomParts.tsx"
---

## Custom drag-to-zoom chart checklist — read before building the next one

The app has three hand-rolled drag-to-zoom charts: `IndexChart.tsx` and `PatrimoineChart.tsx`
(Performance page) and `RatioIndicatorChart.tsx` (Indicateurs page). Each item below is a
regression one of them shipped by re-deriving another's behaviour instead of reusing it.
**`frontend/src/utils/chartZoom.ts` (`clampZoomRange`, `timeAxisStyle`) holds the shared,
tested logic for #3 below: import it, don't re-derive it.** It also has `clampZoom` and `makeAxisStyle` (a time axis on `timeAxisStyle`), which the Performance
page's charts import directly. The period presets (1M/3M/1Y/YTD/5Y/10Y/MAX) live in
`frontend/src/utils/periods.ts`: `PERIODS`, `periodStart`, `periodDateRange` and
`scaleToDateRange` (ending today), plus `parseLocalDate` for a `YYYY-MM-DD` string (a local day,
never `new Date('YYYY-MM-DD')`, which is UTC midnight and lands on the previous day west of UTC).
Copy the preset-button row's JSX shape from `RatioIndicatorChart.tsx` for the next chart.

A chart draws with the same padding object its pointer math reads (`INDEX_CHART_PADDING` in
`components/indexChart.utils.ts`, `CHART_PADDING` in `PatrimoineChart.tsx`): the wealth chart once
drew at 55px left while its brush and crosshair assumed 50px, shifting every zoomed range.

The brush mechanics all three charts (`IndexChart`, `PatrimoineChart`, `RatioIndicatorChart`)
share live in `frontend/src/hooks/useChartZoom.ts`; reuse it for the next chart:
- `useChartZoom`: mouse-down/drag/up into a brush, a finished brush into a date range, and
  Victory's `onZoomDomainChange` ignored while a brush is active. Its `preventDefault: true`
  option covers #2 for a chart without a Victory zoom container.
- Pure helpers: `pointerTime` (pointer to timestamp, null outside the plot), `brushTimeRange`,
  `nearestIndex`, `visibleTimeRange`, `seriesTimeRange`.
- `components/ChartZoomParts.tsx`: the brush overlay (`ZoomBrushOverlay`), the reset button
  (`ResetZoomButton`) and `xZoomContainer`, the x-only `VictoryZoomContainer` that `IndexChart`
  and `PatrimoineChart` use. `RatioIndicatorChart` has no zoom container: its mouse handlers on
  the wrapping `<div>` do the brush and the crosshair, with `preventDefault: true`.
Zoom state, crosshair content and what "reset" means stay in each chart.

1. **Responsive width: never measure a conditionally mounted ref in a `useEffect([])`.** Every
   chart's container `<div ref>` renders only once loading finishes, so on the first render the
   ref is `null`, the effect bails out, never re-runs, and the `ResizeObserver` is never created:
   the width stays at its default. Victory CSS-scales its SVG, so the chart looks right, but the
   pointer math uses the wrong width and drag-to-zoom lands on a shifted range. **Rule:** depend
   on whatever gates the ref's render (`PerformancePage.tsx`'s effect depends on `[loading]`).

2. **Native text-selection during the drag.** `victory-zoom-container`'s `onMouseDown` calls
   `evt.preventDefault()` *unconditionally* — even with `allowPan={false} allowZoom={false}`
   set (confirmed by reading `node_modules/victory-zoom-container/es/zoom-helpers.js`). A
   hand-rolled brush handler that skips this has **no** default protection against native
   browser drag-selection: the whole drag highlights every text node it passes over (axis
   labels, legend) with the browser's native selection color, layered underneath the intended
   brush rectangle. It showed in the WebKitGTK-based Linux desktop window (see
   `.claude/rules/distribution.md`) and not in a Chromium/Playwright check. **Rule:** always call `e.preventDefault()` in the mousedown/brush-start
   handler itself — don't rely on CSS `user-select` alone, and don't assume a Chromium-based
   test catches this class of cross-engine rendering difference.

3. **Axis tick format must never be year-only.** A format that shows only the year once
   zoomed out past some threshold produces visibly duplicated labels ("2001 2001 2001 2002
   2002 2002") the moment the zoomed span covers roughly 1-3 years, since several
   evenly-spaced ticks then legitimately fall within the same calendar year. `timeAxisStyle`
   in `chartZoom.ts` only ever has two tiers — day-level (`yyyy-mm-dd`, zoomed to < 90 days) or
   month-level (`yyyy-mm`, everything else, including fully unzoomed) — plus `tickCount: 16`,
   `fixLabelOverlap: true`, and 45°-angled right-anchored labels; `makeAxisStyle` (same file)
   wraps it with a time scale. Use it for any new time-series chart instead of writing a fresh
   `tickFormat`.

4. **Preset-period buttons and the manual "↺ Réinitialiser zoom" button are both required, and
   are not the same control.** Clicking a preset (including MAX) always clears the "manually
   zoomed" state; a completed drag always sets it and clears the active preset. The reset
   button is shown *only* when a manual drag is active (no preset button highlighted) — it is
   not redundant with clicking MAX, because after a manual drag none of the preset buttons
   visually suggest "click here to get back" (removing it in favour of MAX was reverted after
   user feedback).

5. **Hover tooltip: use the shared `ChartCrosshair` component, never Victory's default flyout
   (`ChartVoronoiContainer`/`ChartTooltip`).** The project's established tooltip style is a
   custom crosshair: a vertical dashed guide line + a dark rounded box showing a date header
   plus one row per series with a small colored bullet, short series name, and bold value
   (`frontend/src/components/ChartCrosshair.tsx`, used by `IndexChart` and `RatioIndicatorChart`).
   Victory's own `ChartVoronoiContainer`/default flyout renders full legend-length text (e.g.
   "Croissance — Ratio (base 100)") with no color bullets and no shared styling — visibly
   inconsistent the moment two chart types sit near each other in the UI. **Rule:** for any new
   time-series chart, track the nearest data point by date on `mousemove` (skip this while a
   zoom-brush drag is active) and render `<ChartCrosshair crosshair={...} />` with **short**
   series names (no "(base 100)"/"(N ans)"/unit suffixes — those stay in the static legend
   below the chart, not the tooltip) — don't wire up `ChartVoronoiContainer` at all.

