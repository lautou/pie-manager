// SPDX-License-Identifier: AGPL-3.0-or-later
/** Markup shared by the drag-to-zoom charts (see hooks/useChartZoom.ts). */
import { useTranslation } from 'react-i18next';
import { VictoryZoomContainer } from 'victory-zoom-container';
import type { XYZoomDomain, ZoomBrush } from '../hooks/useChartZoom';
import './charts.css';

/** Translucent rectangle drawn over the chart while a zoom brush is dragged. */
export function ZoomBrushOverlay({ brush, testId }: { brush: ZoomBrush; testId?: string }) {
  return (
    <div data-testid={testId} className="chart-zoom-brush" style={{
      left: Math.min(brush.startX, brush.endX),
      width: Math.abs(brush.endX - brush.startX),
    }} />
  );
}

/** The "↺ Reset zoom" button shown in a chart's title while it is manually zoomed. */
export function ResetZoomButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      onClick={onClick}
      className="chart-reset-zoom-btn"
    >
      ↺ {t('common.resetZoom')}
    </button>
  );
}

/**
 * Victory zoom container driven only by the chart's own brush (no built-in pan or wheel zoom):
 * it applies `zoomDomain` and reports domain changes.
 */
export function xZoomContainer(
  zoomDomain: XYZoomDomain | undefined,
  onZoomDomainChange: (domain: XYZoomDomain) => void,
) {
  return (
    <VictoryZoomContainer
      zoomDomain={zoomDomain}
      // Victory reports back the time-axis domain shape it was given.
      onZoomDomainChange={(domain) => onZoomDomainChange(domain as XYZoomDomain)}
      zoomDimension="x" allowPan={false} allowZoom={false}
    />
  );
}
