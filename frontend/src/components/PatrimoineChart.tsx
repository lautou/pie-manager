// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  Content, ContentVariants,
} from '@patternfly/react-core';
import {
	Chart,
	ChartArea,
	ChartAxis,
	ChartGroup,
	ChartThemeColor
} from '@patternfly/react-charts/victory';
import type { BrushState } from './IndexChart';
import { ResetZoomButton, ZoomBrushOverlay, xZoomContainer } from './ChartZoomParts';
import {
  nearestIndex, pointerTime, seriesTimeRange, useChartZoom, visibleTimeRange,
} from '../hooks/useChartZoom';
import { clampZoom, makeAxisStyle, type ZoomDomain } from '../utils/chartZoom';
import { formatEUR, formatLocaleDate } from '../utils/format';
import { scaleToDateRange, type Period } from '../utils/periods';
import { CHART_GRID_STROKE } from '../theme/chartPalette';
import './charts.css';

interface PatrimoineChartProps {
  patrimoineData: { x: Date; y: number }[];
  zoomPatrimoine: ZoomDomain | undefined;
  setZoomPatrimoine: (z: ZoomDomain | undefined) => void;
  isManuallyZoomed: boolean;
  setIsManuallyZoomed: (v: boolean) => void;
  brush: BrushState;
  setBrush: React.Dispatch<React.SetStateAction<BrushState>>;
  chartWidth: number;
  timeScale: Period;
}

/** Plot padding, shared by the drawing and the pointer math. */
const CHART_PADDING = { top: 10, right: 10, bottom: 70, left: 50 } as const;
const { left: CHART_PADDING_LEFT, right: CHART_PADDING_RIGHT } = CHART_PADDING;
/** The narrowest range a drag can zoom the wealth chart to. */
const MIN_ZOOM_PATRIMOINE_MS = 7 * 86_400_000;
const timeOfPoint = (d: { x: Date }) => d.x.getTime();

type CrosshairState = {
  xPx: number;
  date: Date;
  value: number;
  containerWidth: number;
} | null;

export default function PatrimoineChart({
  patrimoineData,
  zoomPatrimoine, setZoomPatrimoine,
  isManuallyZoomed, setIsManuallyZoomed,
  brush, setBrush,
  chartWidth,
  timeScale,
}: PatrimoineChartProps) {
  const { t } = useTranslation();
  const patrimoineChartRef = useRef<HTMLDivElement>(null);
  const [crosshair, setCrosshair] = useState<CrosshairState>(null);

  const maxVal = patrimoineData.length ? Math.max(...patrimoineData.map((d) => d.y)) : 100;
  const minVal = patrimoineData.length ? Math.min(...patrimoineData.map((d) => d.y)) : 0;

  const depAxisStyle = { tickLabels: { fontSize: 10 }, grid: { stroke: CHART_GRID_STROKE, strokeWidth: 0.5 } };

  const applyZoom = (domain: ZoomDomain) => {
    setZoomPatrimoine(clampZoom(domain, MIN_ZOOM_PATRIMOINE_MS));
    setIsManuallyZoomed(true);
  };

  const visibleRange = visibleTimeRange(zoomPatrimoine?.x, seriesTimeRange(patrimoineData, timeOfPoint));

  const { pointer, startBrush, dragBrush, endBrush, cancelBrush, onZoomDomainChange } = useChartZoom({
    chartRef: patrimoineChartRef,
    brush, setBrush,
    createBrush: (x) => ({ startX: x, endX: x, active: true, chartId: 'patrimoine' as const }),
    paddingLeft: CHART_PADDING_LEFT,
    paddingRight: CHART_PADDING_RIGHT,
    visibleRange,
    onBrushZoom: (start, end) => applyZoom({ x: [start, end] }),
    onContainerZoom: applyZoom,
  });

  const moveBrush = (e: React.MouseEvent) => {
    const p = pointer(e);
    if (!p) return;
    const { xPx, width } = p;

    // Update brush drag if active; the crosshair only shows while not dragging a brush
    if (dragBrush(xPx) || patrimoineData.length < 2) { setCrosshair(null); return; }

    const tMs = pointerTime(xPx, width, CHART_PADDING_LEFT, CHART_PADDING_RIGHT, visibleRange!);
    if (tMs === null) { setCrosshair(null); return; }
    const nearest = patrimoineData[nearestIndex(patrimoineData, timeOfPoint, tMs)];
    setCrosshair({ xPx, date: nearest.x, value: nearest.y, containerWidth: width });
  };

  return (
    <Card className="chart-card">
      <CardTitle>
        <div className="chart-title-row-nowrap">
          <span>{t('performance.wealthChart.title')}</span>
          {isManuallyZoomed && (
            <ResetZoomButton onClick={() => { setZoomPatrimoine(scaleToDateRange(timeScale)); setIsManuallyZoomed(false); }} />
          )}
        </div>
      </CardTitle>
      <CardBody className="chart-card-body">
        {patrimoineData.length === 0 ? (
          <Content>
            <Content component={ContentVariants.p}>{t('performance.wealthChart.noData')}</Content>
          </Content>
        ) : (
          <div
            ref={patrimoineChartRef}
            className="chart-plot"
            onMouseDown={startBrush}
            onMouseMove={moveBrush}
            onMouseUp={endBrush}
            onMouseLeave={() => { cancelBrush(); setCrosshair(null); }}
          >
            {brush?.active && brush.chartId === 'patrimoine' && <ZoomBrushOverlay brush={brush} />}
            {crosshair && !brush?.active && (
              <>
                {/* Vertical crosshair line */}
                <div
                  data-testid="crosshair-line"
                  className="chart-crosshair-line"
                  style={{ left: crosshair.xPx }}
                />
                {/* Tooltip */}
                <div
                  data-testid="crosshair-tooltip"
                  className="chart-crosshair-tooltip"
                  style={{
                    left: crosshair.xPx + 8 > crosshair.containerWidth - 150
                      ? crosshair.xPx - 140
                      : crosshair.xPx + 8,
                  }}
                >
                  <div>{formatLocaleDate(crosshair.date)}</div>
                  <div className="chart-bold">{formatEUR(crosshair.value)}</div>
                </div>
              </>
            )}
            <Chart
              ariaDesc={t('performance.wealthChart.aria')}
              ariaTitle={t('performance.patrimoine')}
              height={340} width={chartWidth}
              padding={CHART_PADDING}
              domain={{ y: [minVal * 0.95, maxVal * 1.02] }}
              themeColor={ChartThemeColor.blue}
              containerComponent={xZoomContainer(zoomPatrimoine, onZoomDomainChange)}
            >
              <ChartAxis {...makeAxisStyle(zoomPatrimoine)} />
              <ChartAxis dependentAxis tickFormat={(y: number) => y >= 1000 ? `${(y / 1000).toFixed(0)}k€` : `${y}€`} style={depAxisStyle} />
              <ChartGroup>
                <ChartArea data={patrimoineData} interpolation="monotoneX" />
              </ChartGroup>
            </Chart>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
