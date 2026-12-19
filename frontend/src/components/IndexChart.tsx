// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  ToggleGroup, ToggleGroupItem,
} from '@patternfly/react-core';
import ChartCrosshair, { type ChartCrosshairState } from './ChartCrosshair';
import { ResetZoomButton, ZoomBrushOverlay, xZoomContainer } from './ChartZoomParts';
import IndexChartLegend from './IndexChartLegend';
import IndexChartPlot from './IndexChartPlot';
import {
  nearestIndex, pointerTime, seriesTimeRange, useChartZoom, visibleTimeRange,
} from '../hooks/useChartZoom';
import {
  crosshairPrimaryData, crosshairSeries, pointerBaseData, timeOfPoint,
  type IndexChartData, type IndexPoint, type IndexView,
} from './indexChart.utils';
import './charts.css';

export type { IndexView } from './indexChart.utils';

const CHART_PADDING_RIGHT = 10;

/** The view toggle's buttons, in display order, with their label key. */
const VIEW_TOGGLES: { view: IndexView; labelKey: string }[] = [
  { view: 'total', labelKey: 'common.total' },
  { view: 'strategie', labelKey: 'performance.indexChart.strategies' },
  { view: 'pools', labelKey: 'performance.indexChart.pools' },
  { view: 'positions', labelKey: 'performance.indexChart.positions' },
];

export type BrushState = {
  startX: number;
  endX: number;
  active: boolean;
  chartId: 'index' | 'patrimoine';
} | null;

interface IndexChartProps {
  indexView: IndexView;
  setIndexView: (v: IndexView) => void;
  zoomIndex: { x?: [Date, Date]; y?: [number, number] } | undefined;
  setZoomIndex: (z: { x?: [Date, Date]; y?: [number, number] } | undefined) => void;
  isManuallyZoomed: boolean;
  setIsManuallyZoomed: (v: boolean) => void;
  brush: BrushState;
  setBrush: React.Dispatch<React.SetStateAction<BrushState>>;
  chartWidth: number;
  chartContainerRef: React.RefObject<HTMLDivElement | null>;
  timeScale: string;
  scaleToDateRange: (scale: string) => { x: [Date, Date] } | undefined;
  totalIndexData: { x: Date; y: number }[];
  offIndexData: { x: Date; y: number }[];
  defIndexData: { x: Date; y: number }[];
  poolSeriesData: Record<string, { x: Date; y: number; name: string }[]>;
  holdingSeriesData: Record<string, { x: Date; y: number; ticker: string }[]>;
  holdingColorMap: Record<string, string>;
  poolColorMap: Record<string, string>;
  activePools: string[];
  activeHoldingTickers: string[];
  visiblePools: Set<string> | null;
  setVisiblePools: React.Dispatch<React.SetStateAction<Set<string> | null>>;
  visibleStrats: Set<string> | null;
  setVisibleStrats: React.Dispatch<React.SetStateAction<Set<string> | null>>;
  visibleHoldings: Set<string> | null;
  setVisibleHoldings: React.Dispatch<React.SetStateAction<Set<string> | null>>;
  makeAxisStyle: (zoomDom?: { x?: [Date, Date] }) => object;
  clampZoom: (
    domain: { x?: [Date, Date]; y?: [number, number] },
    minMs: number
  ) => { x?: [Date, Date]; y?: [number, number] };
  MIN_ZOOM_INDEX_MS: number;
  CHART_PADDING_LEFT: number;
}

export default function IndexChart({
  indexView, setIndexView,
  zoomIndex, setZoomIndex,
  isManuallyZoomed, setIsManuallyZoomed,
  brush, setBrush,
  chartWidth, chartContainerRef,
  timeScale, scaleToDateRange,
  totalIndexData, offIndexData, defIndexData,
  poolSeriesData, holdingSeriesData, holdingColorMap, poolColorMap,
  activePools, activeHoldingTickers,
  visiblePools, setVisiblePools,
  visibleStrats, setVisibleStrats,
  visibleHoldings, setVisibleHoldings,
  makeAxisStyle, clampZoom,
  MIN_ZOOM_INDEX_MS, CHART_PADDING_LEFT,
}: IndexChartProps) {
  const { t } = useTranslation();
  const indexChartRef = useRef<HTMLDivElement>(null);
  const [crosshair, setCrosshair] = useState<ChartCrosshairState>(null);

  const data: IndexChartData = {
    totalIndexData, offIndexData, defIndexData,
    poolSeriesData, holdingSeriesData, holdingColorMap, poolColorMap,
    activePools, activeHoldingTickers,
    visiblePools, visibleStrats, visibleHoldings,
  };

  const applyZoom = (domain: { x?: [Date, Date]; y?: [number, number] }) => {
    setZoomIndex(clampZoom(domain, MIN_ZOOM_INDEX_MS));
    setIsManuallyZoomed(true);
  };

  const visibleRange = visibleTimeRange(zoomIndex?.x, seriesTimeRange(pointerBaseData(data), timeOfPoint));

  const { pointer, startBrush, dragBrush, endBrush, cancelBrush, onZoomDomainChange } = useChartZoom({
    chartRef: indexChartRef,
    brush, setBrush,
    createBrush: (x) => ({ startX: x, endX: x, active: true, chartId: 'index' as const }),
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
    if (dragBrush(xPx)) { setCrosshair(null); return; }

    const tMs = visibleRange && pointerTime(xPx, width, CHART_PADDING_LEFT, CHART_PADDING_RIGHT, visibleRange);
    if (tMs === null) { setCrosshair(null); return; }

    const findNearest = (points: IndexPoint[]): IndexPoint | null =>
      points[nearestIndex(points, timeOfPoint, tMs)] ?? null;

    const series = crosshairSeries(
      indexView, data,
      { total: t('common.total'), strategy: (key) => t(`performance.strategy.${key}`) },
      findNearest,
    );
    // Determine hoverDate from the primary data for the current view
    const hoverDate = findNearest(crosshairPrimaryData(indexView, data))?.x ?? null;

    if (hoverDate && series.length) {
      setCrosshair({ xPx, date: hoverDate, series, containerWidth: width });
    } else {
      setCrosshair(null);
    }
  };

  const resetZoom = () => { setZoomIndex(scaleToDateRange(timeScale)); setIsManuallyZoomed(false); };
  const zoomContainer = xZoomContainer(zoomIndex, onZoomDomainChange);

  return (
    <Card className="chart-card">
      <CardTitle>
        <div className="chart-title-row">
          <span>{t('performance.indexChart.title')}</span>
          <ToggleGroup aria-label={t('performance.indexChart.view')}>
            {VIEW_TOGGLES.map(({ view, labelKey }) => (
              <ToggleGroupItem
                key={view}
                text={t(labelKey)}
                isSelected={indexView === view}
                onChange={() => { setIndexView(view); resetZoom(); }}
              />
            ))}
          </ToggleGroup>
          {isManuallyZoomed && <ResetZoomButton onClick={resetZoom} />}
        </div>
      </CardTitle>
      <CardBody className="chart-card-body">
        {/* Legend for multi-series views */}
        <IndexChartLegend
          indexView={indexView}
          activePools={activePools}
          activeHoldingTickers={activeHoldingTickers}
          holdingColorMap={holdingColorMap}
          poolColorMap={poolColorMap}
          visiblePools={visiblePools}
          setVisiblePools={setVisiblePools}
          visibleStrats={visibleStrats}
          setVisibleStrats={setVisibleStrats}
          visibleHoldings={visibleHoldings}
          setVisibleHoldings={setVisibleHoldings}
        />

        <div
          ref={indexChartRef}
          className="chart-plot"
          onMouseDown={startBrush}
          onMouseMove={moveBrush}
          onMouseUp={endBrush}
          onMouseLeave={() => { cancelBrush(); setCrosshair(null); }}
        >
          {/* Visible brush rectangle overlay */}
          {brush?.active && brush.chartId === 'index' && <ZoomBrushOverlay brush={brush} />}
          {/* Crosshair overlay */}
          <ChartCrosshair crosshair={brush?.active ? null : crosshair} />
          <div ref={chartContainerRef} className="chart-fill">
            <IndexChartPlot
              indexView={indexView}
              data={data}
              chartWidth={chartWidth}
              zoomContainer={zoomContainer}
              xAxisProps={makeAxisStyle(zoomIndex)}
            />
          </div>
        </div>

        {indexView !== 'total' && (
          <div className="chart-footnote">
            {t('performance.indexChart.footnote')}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
