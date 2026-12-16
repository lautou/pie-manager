// SPDX-License-Identifier: AGPL-3.0-or-later
/** Markup shared by the drag-to-zoom charts (see hooks/useChartZoom.ts). */
import { useTranslation } from 'react-i18next';
import { VictoryZoomContainer } from 'victory-zoom-container';
import type { XYZoomDomain, ZoomBrush } from '../hooks/useChartZoom';

/** Translucent rectangle drawn over the chart while a zoom brush is dragged. */
export function ZoomBrushOverlay({ brush, testId }: { brush: ZoomBrush; testId?: string }) {
  return (
    <div data-testid={testId} style={{
      position: 'absolute',
      left: Math.min(brush.startX, brush.endX),
      top: 0,
      width: Math.abs(brush.endX - brush.startX),
      height: '100%',
      background: 'rgba(0, 102, 204, 0.15)',
      border: '2px solid rgba(0, 102, 204, 0.6)',
      borderRadius: 2,
      pointerEvents: 'none',
      zIndex: 10,
    }} />
  );
}

/** The "↺ Reset zoom" button shown in a chart's title while it is manually zoomed. */
export function ResetZoomButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      onClick={onClick}
      style={{ fontSize: '0.75rem', padding: '2px 8px', cursor: 'pointer', border: '1px solid #ccc', borderRadius: 3, background: '#f5f5f5' }}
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
