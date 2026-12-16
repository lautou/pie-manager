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
import { formatEUR, formatLocaleDate } from '../utils/format';

interface PatrimoineChartProps {
  patrimoineData: { x: Date; y: number }[];
  zoomPatrimoine: { x?: [Date, Date]; y?: [number, number] } | undefined;
  setZoomPatrimoine: (z: { x?: [Date, Date]; y?: [number, number] } | undefined) => void;
  isManuallyZoomed: boolean;
  setIsManuallyZoomed: (v: boolean) => void;
  brush: BrushState;
  setBrush: React.Dispatch<React.SetStateAction<BrushState>>;
  chartWidth: number;
  timeScale: string;
  scaleToDateRange: (scale: string) => { x: [Date, Date] } | undefined;
  makeAxisStyle: (zoomDom?: { x?: [Date, Date] }) => object;
  clampZoom: (
    domain: { x?: [Date, Date]; y?: [number, number] },
    minMs: number
  ) => { x?: [Date, Date]; y?: [number, number] };
  MIN_ZOOM_PATRIMOINE_MS: number;
  CHART_PADDING_LEFT: number;
}

const CHART_PADDING_RIGHT = 10;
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
  timeScale, scaleToDateRange,
  makeAxisStyle, clampZoom,
  MIN_ZOOM_PATRIMOINE_MS, CHART_PADDING_LEFT,
}: PatrimoineChartProps) {
  const { t } = useTranslation();
  const patrimoineChartRef = useRef<HTMLDivElement>(null);
  const [crosshair, setCrosshair] = useState<CrosshairState>(null);

  const maxVal = patrimoineData.length ? Math.max(...patrimoineData.map((d) => d.y)) : 100;
  const minVal = patrimoineData.length ? Math.min(...patrimoineData.map((d) => d.y)) : 0;

  const depAxisStyle = { tickLabels: { fontSize: 10 }, grid: { stroke: '#d4d4d4', strokeWidth: 0.5 } };

  const applyZoom = (domain: { x?: [Date, Date]; y?: [number, number] }) => {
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
    <Card style={{ marginBottom: '1.5rem' }}>
      <CardTitle>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <span>{t('performance.wealthChart.title')}</span>
          {isManuallyZoomed && (
            <ResetZoomButton onClick={() => { setZoomPatrimoine(scaleToDateRange(timeScale)); setIsManuallyZoomed(false); }} />
          )}
        </div>
      </CardTitle>
      <CardBody style={{ padding: '1rem 1rem 0.5rem' }}>
        {patrimoineData.length === 0 ? (
          <Content>
            <Content component={ContentVariants.p}>{t('performance.wealthChart.noData')}</Content>
          </Content>
        ) : (
          <div
            ref={patrimoineChartRef}
            style={{ width: '100%', height: 340, position: 'relative', userSelect: 'none' }}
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
                  style={{
                    position: 'absolute',
                    left: crosshair.xPx,
                    top: 10,
                    width: 1,
                    height: 'calc(100% - 80px)',
                    borderLeft: '1px dashed rgba(60,63,66,0.5)',
                    pointerEvents: 'none',
                    zIndex: 11,
                  }}
                />
                {/* Tooltip */}
                <div
                  data-testid="crosshair-tooltip"
                  style={{
                    position: 'absolute',
                    left: crosshair.xPx + 8 > crosshair.containerWidth - 150
                      ? crosshair.xPx - 140
                      : crosshair.xPx + 8,
                    top: 16,
                    background: 'rgba(21,21,21,0.85)',
                    color: '#fff',
                    borderRadius: 4,
                    padding: '4px 8px',
                    fontSize: '0.78rem',
                    pointerEvents: 'none',
                    zIndex: 12,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <div>{formatLocaleDate(crosshair.date)}</div>
                  <div style={{ fontWeight: 'bold' }}>{formatEUR(crosshair.value)}</div>
                </div>
              </>
            )}
            <Chart
              ariaDesc={t('performance.wealthChart.aria')}
              ariaTitle={t('performance.patrimoine')}
              height={340} width={chartWidth}
              padding={{ bottom: 70, left: 55, right: 10, top: 10 }}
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
