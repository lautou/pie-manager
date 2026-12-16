// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  ToggleGroup, ToggleGroupItem,
} from '@patternfly/react-core';
import {
	Chart,
	ChartAxis,
	ChartGroup,
	ChartLine,
	ChartThemeColor
} from '@patternfly/react-charts/victory';
import ChartCrosshair, { type ChartCrosshairSeries, type ChartCrosshairState } from './ChartCrosshair';
import { ResetZoomButton, ZoomBrushOverlay, xZoomContainer } from './ChartZoomParts';
import {
  nearestIndex, pointerTime, seriesTimeRange, useChartZoom, visibleTimeRange,
} from '../hooks/useChartZoom';

export type IndexView = 'total' | 'strategie' | 'pools' | 'positions';

export const POOL_COLORS: Record<string, string> = {
  Asie:    '#0066CC',
  Energie: '#F0AB00',
  Or:      '#B8860B',
  Yen:     '#3E8635',
  Legacy:  '#8A8D90',
};

export const HOLDING_COLORS: string[] = [
  '#0066CC', '#F0AB00', '#3E8635', '#C9190B', '#8481DD',
  '#009596', '#F4C145', '#EC7A08', '#A2D9D9', '#B2A3FF',
  '#EF9234', '#23511E', '#7D1007', '#004D63', '#8B8B00',
  '#C73600', '#519DE9', '#6EC664', '#BEF5CA', '#F9E0A2',
];

const OFF_COLOR = '#0066CC';
const DEF_COLOR = '#3E8635';
const CHART_PADDING_RIGHT = 10;
const timeOfPoint = (d: { x: Date }) => d.x.getTime();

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
  poolSeriesData, holdingSeriesData, holdingColorMap,
  activePools, activeHoldingTickers,
  visiblePools, setVisiblePools,
  visibleStrats, setVisibleStrats,
  visibleHoldings, setVisibleHoldings,
  makeAxisStyle, clampZoom,
  MIN_ZOOM_INDEX_MS, CHART_PADDING_LEFT,
}: IndexChartProps) {
  const { t } = useTranslation();
  // 'Offensif'/'Défensif' stay the internal series keys; only their label is translated.
  const stratLabel = (key: string) => t(`performance.strategy.${key}`);
  const indexChartRef = useRef<HTMLDivElement>(null);
  const [crosshair, setCrosshair] = useState<ChartCrosshairState>(null);

  const isPoolVisible    = (n: string) => visiblePools    === null || visiblePools.has(n);
  const isStratVisible   = (n: string) => visibleStrats   === null || visibleStrats.has(n);
  const isHoldingVisible = (t: string) => visibleHoldings === null || visibleHoldings.has(t);

  const soloToggle = (setter: React.Dispatch<React.SetStateAction<Set<string> | null>>) =>
    (name: string) => setter((prev) => {
      if (prev === null) return new Set([name]);
      if (prev.has(name)) { const next = new Set(prev); next.delete(name); return next.size === 0 ? null : next; }
      return new Set([...prev, name]);
    });

  const togglePool    = soloToggle(setVisiblePools);
  const toggleStrat   = soloToggle(setVisibleStrats);
  const toggleHolding = soloToggle(setVisibleHoldings);

  const allHoldingVals = activeHoldingTickers
    .filter((t) => isHoldingVisible(t))
    .flatMap((t) => (holdingSeriesData[t] ?? []).map((d) => d.y));
  const minHoldingVal = allHoldingVals.length ? Math.min(...allHoldingVals) : 0;
  const maxHoldingVal = allHoldingVals.length ? Math.max(...allHoldingVals) : 150;

  const allIndexVals =
    indexView === 'total'
      ? totalIndexData.map((d) => d.y)
      : indexView === 'strategie'
      ? [
          ...(isStratVisible('Offensif') ? offIndexData : []),
          ...(isStratVisible('Défensif') ? defIndexData : []),
        ].map((d) => d.y)
      : indexView === 'pools'
      ? Object.entries(poolSeriesData)
          .filter(([name]) => activePools.includes(name) && isPoolVisible(name))
          .flatMap(([, data]) => data)
          .map((d) => d.y)
      : [];
  const minIdx = allIndexVals.length ? Math.min(...allIndexVals) : 0;
  const maxIdx = allIndexVals.length ? Math.max(...allIndexVals) : 150;

  const depAxisStyle = { tickLabels: { fontSize: 10 }, grid: { stroke: '#d4d4d4', strokeWidth: 0.5 } };

  const applyZoom = (domain: { x?: [Date, Date]; y?: [number, number] }) => {
    setZoomIndex(clampZoom(domain, MIN_ZOOM_INDEX_MS));
    setIsManuallyZoomed(true);
  };

  // The x range the pointer maps onto, for the brush zoom and the crosshair alike: the total
  // series, or a strategy series when the total one is empty (e.g. in the strategy view).
  const baseData = totalIndexData.length ? totalIndexData : offIndexData.length ? offIndexData : defIndexData;
  const visibleRange = visibleTimeRange(zoomIndex?.x, seriesTimeRange(baseData, timeOfPoint));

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

    const findNearest = (data: { x: Date; y: number }[]): { x: Date; y: number } | null =>
      data[nearestIndex(data, timeOfPoint, tMs)] ?? null;

    const series: ChartCrosshairSeries[] = [];

    const addToSeries = (name: string, data: { x: Date; y: number }[], color: string) => {
      const pt = findNearest(data);
      if (pt) series.push({ name, value: pt.y, color });
    };

    if (indexView === 'total') {
      addToSeries(t('common.total'), totalIndexData, '#3E8635');
    } else if (indexView === 'strategie') {
      if (isStratVisible('Offensif')) addToSeries(stratLabel('Offensif'), offIndexData, OFF_COLOR);
      if (isStratVisible('Défensif')) addToSeries(stratLabel('Défensif'), defIndexData, DEF_COLOR);
    } else if (indexView === 'pools') {
      for (const name of activePools.filter((n) => isPoolVisible(n))) {
        addToSeries(name, poolSeriesData[name] ?? [], POOL_COLORS[name] ?? '#6A6E73');
      }
    } else {
      for (const ticker of activeHoldingTickers.filter((t) => isHoldingVisible(t))) {
        addToSeries(ticker, holdingSeriesData[ticker] ?? [], holdingColorMap[ticker] ?? '#6A6E73');
      }
    }

    // Determine hoverDate from the primary data for the current view
    const primaryData =
      indexView === 'total' ? totalIndexData
      : indexView === 'strategie' ? [...offIndexData, ...defIndexData]
      : indexView === 'pools' ? activePools.flatMap((n) => poolSeriesData[n] ?? [])
      : activeHoldingTickers.flatMap((t) => holdingSeriesData[t] ?? []);
    const hoverDate = findNearest(primaryData)?.x ?? null;

    if (hoverDate && series.length) {
      setCrosshair({ xPx, date: hoverDate, series, containerWidth: width });
    } else {
      setCrosshair(null);
    }
  };

  const resetZoom = () => { setZoomIndex(scaleToDateRange(timeScale)); setIsManuallyZoomed(false); };
  const zoomContainer = xZoomContainer(zoomIndex, onZoomDomainChange);

  return (
    <Card style={{ marginBottom: '1.5rem' }}>
      <CardTitle>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <span>{t('performance.indexChart.title')}</span>
          <ToggleGroup aria-label={t('performance.indexChart.view')}>
            <ToggleGroupItem
              text={t('common.total')}
              isSelected={indexView === 'total'}
              onChange={() => { setIndexView('total'); resetZoom(); }}
            />
            <ToggleGroupItem
              text={t('performance.indexChart.strategies')}
              isSelected={indexView === 'strategie'}
              onChange={() => { setIndexView('strategie'); resetZoom(); }}
            />
            <ToggleGroupItem
              text={t('performance.indexChart.pools')}
              isSelected={indexView === 'pools'}
              onChange={() => { setIndexView('pools'); resetZoom(); }}
            />
            <ToggleGroupItem
              text={t('performance.indexChart.positions')}
              isSelected={indexView === 'positions'}
              onChange={() => { setIndexView('positions'); resetZoom(); }}
            />
          </ToggleGroup>
          {isManuallyZoomed && <ResetZoomButton onClick={resetZoom} />}
        </div>
      </CardTitle>
      <CardBody style={{ padding: '1rem 1rem 0.5rem' }}>
        {/* Legend for multi-series views */}
        {indexView === 'strategie' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
            {[{ key: 'Offensif', color: OFF_COLOR }, { key: 'Défensif', color: DEF_COLOR }].map(({ key, color }) => {
              const hidden = !isStratVisible(key);
              return (
                <button key={key} onClick={() => toggleStrat(key)} title={hidden ? t('performance.indexChart.show') : t('performance.indexChart.hide')} style={{
                  background: 'none', border: '1px solid transparent', borderRadius: 4, cursor: 'pointer',
                  padding: '2px 8px', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 4,
                  opacity: hidden ? 0.35 : 1, textDecoration: hidden ? 'line-through' : 'none',
                }}>
                  <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 2, backgroundColor: hidden ? '#bbb' : color }} />
                  {stratLabel(key)}
                </button>
              );
            })}
            {visibleStrats !== null && (['Offensif', 'Défensif'].some(k => !isStratVisible(k))) && (
              <button onClick={() => setVisibleStrats(null)} style={{
                fontSize: '0.75rem', padding: '2px 8px', cursor: 'pointer',
                border: '1px solid #0066CC', borderRadius: 3, background: '#e8f0fe', color: '#0066CC',
              }}>↺ {t('performance.indexChart.showAll')}</button>
            )}
          </div>
        )}
        {indexView === 'pools' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
            {activePools.map((name) => {
              const hidden = !isPoolVisible(name);
              const color = POOL_COLORS[name] ?? '#6A6E73';
              return (
                <button key={name} onClick={() => togglePool(name)} title={hidden ? t('performance.indexChart.show') : t('performance.indexChart.hide')} style={{
                  background: 'none', border: '1px solid transparent', borderRadius: 4, cursor: 'pointer',
                  padding: '2px 8px', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 4,
                  opacity: hidden ? 0.35 : 1, textDecoration: hidden ? 'line-through' : 'none',
                }}>
                  <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 2, backgroundColor: hidden ? '#bbb' : color }} />
                  {name}
                </button>
              );
            })}
            {visiblePools !== null && activePools.some(n => !isPoolVisible(n)) && (
              <button onClick={() => setVisiblePools(null)} style={{
                fontSize: '0.75rem', padding: '2px 8px', cursor: 'pointer',
                border: '1px solid #0066CC', borderRadius: 3, background: '#e8f0fe', color: '#0066CC',
              }}>↺ {t('performance.indexChart.showAll')}</button>
            )}
          </div>
        )}
        {indexView === 'positions' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
            {activeHoldingTickers.map((ticker) => {
              const hidden = !isHoldingVisible(ticker);
              const color = holdingColorMap[ticker];
              const label = ticker.length > 12 ? ticker.slice(0, 12) + '…' : ticker;
              return (
                <button key={ticker} onClick={() => toggleHolding(ticker)} title={hidden ? t('performance.indexChart.show') : t('performance.indexChart.hide')} style={{
                  background: 'none', border: '1px solid transparent', borderRadius: 4, cursor: 'pointer',
                  padding: '2px 8px', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 4,
                  opacity: hidden ? 0.35 : 1, textDecoration: hidden ? 'line-through' : 'none',
                }}>
                  <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 2, backgroundColor: hidden ? '#bbb' : color }} />
                  {label}
                </button>
              );
            })}
            {visibleHoldings !== null && activeHoldingTickers.some(t => !isHoldingVisible(t)) && (
              <button onClick={() => setVisibleHoldings(null)} style={{
                fontSize: '0.75rem', padding: '2px 8px', cursor: 'pointer',
                border: '1px solid #0066CC', borderRadius: 3, background: '#e8f0fe', color: '#0066CC',
              }}>↺ {t('performance.indexChart.showAll')}</button>
            )}
          </div>
        )}

        <div
          ref={indexChartRef}
          style={{ width: '100%', height: 340, position: 'relative', userSelect: 'none' }}
          onMouseDown={startBrush}
          onMouseMove={moveBrush}
          onMouseUp={endBrush}
          onMouseLeave={() => { cancelBrush(); setCrosshair(null); }}
        >
          {/* Visible brush rectangle overlay */}
          {brush?.active && brush.chartId === 'index' && <ZoomBrushOverlay brush={brush} />}
          {/* Crosshair overlay */}
          <ChartCrosshair crosshair={brush?.active ? null : crosshair} />
          <div ref={chartContainerRef} style={{ width: '100%', height: '100%' }}>
            {indexView === 'total' && totalIndexData.length > 0 && (
              <Chart
                ariaDesc={t('performance.indexChart.ariaTotal')}
                height={340} width={chartWidth}
                padding={{ bottom: 70, left: 50, right: 10, top: 10 }}
                domain={{ y: [Math.min(minIdx * 0.97, 95), maxIdx * 1.02] }}
                themeColor={ChartThemeColor.green}
                containerComponent={zoomContainer}
              >
                <ChartAxis {...makeAxisStyle(zoomIndex)} />
                <ChartAxis dependentAxis tickFormat={(y: number) => y.toFixed(0)} style={depAxisStyle} />
                <ChartGroup>
                  <ChartLine data={totalIndexData} interpolation="monotoneX" />
                </ChartGroup>
              </Chart>
            )}

            {indexView === 'strategie' && (offIndexData.length > 0 || defIndexData.length > 0) && (
              <Chart
                ariaDesc={t('performance.indexChart.ariaStrategies')}
                height={340} width={chartWidth}
                padding={{ bottom: 70, left: 50, right: 10, top: 10 }}
                domain={{ y: [Math.min(minIdx * 0.97, 95), maxIdx * 1.02] }}
                themeColor={ChartThemeColor.multi}
                containerComponent={zoomContainer}
              >
                <ChartAxis {...makeAxisStyle(zoomIndex)} />
                <ChartAxis dependentAxis tickFormat={(y: number) => y.toFixed(0)} style={depAxisStyle} />
                <ChartGroup>
                  {isStratVisible('Offensif') && <ChartLine data={offIndexData} interpolation="monotoneX" style={{ data: { stroke: OFF_COLOR } }} />}
                  {isStratVisible('Défensif') && <ChartLine data={defIndexData} interpolation="monotoneX" style={{ data: { stroke: DEF_COLOR } }} />}
                </ChartGroup>
              </Chart>
            )}

            {indexView === 'pools' && Object.keys(poolSeriesData).length > 0 && (
              <Chart
                ariaDesc={t('performance.indexChart.ariaPools')}
                height={340} width={chartWidth}
                padding={{ bottom: 70, left: 50, right: 10, top: 10 }}
                domain={{ y: [Math.min(minIdx * 0.97, 95), maxIdx * 1.02] }}
                themeColor={ChartThemeColor.multi}
                containerComponent={zoomContainer}
              >
                <ChartAxis {...makeAxisStyle(zoomIndex)} />
                <ChartAxis dependentAxis tickFormat={(y: number) => y.toFixed(0)} style={depAxisStyle} />
                <ChartGroup>
                  {activePools.filter((name) => isPoolVisible(name)).map((name) => (
                    <ChartLine
                      key={name}
                      data={poolSeriesData[name]}
                      interpolation="monotoneX"
                      style={{ data: { stroke: POOL_COLORS[name] ?? '#6A6E73' } }}
                    />
                  ))}
                </ChartGroup>
              </Chart>
            )}

            {indexView === 'positions' && activeHoldingTickers.length > 0 && (
              <Chart
                ariaDesc={t('performance.indexChart.ariaPositions')}
                height={340} width={chartWidth}
                padding={{ bottom: 70, left: 50, right: 10, top: 10 }}
                domain={{ y: [Math.min(minHoldingVal * 0.97, 95), maxHoldingVal * 1.02] }}
                themeColor={ChartThemeColor.multi}
                containerComponent={zoomContainer}
              >
                <ChartAxis {...makeAxisStyle(zoomIndex)} />
                <ChartAxis dependentAxis tickFormat={(y: number) => y.toFixed(0)} style={depAxisStyle} />
                <ChartGroup>
                  {activeHoldingTickers.filter((t) => isHoldingVisible(t)).map((ticker) => (
                    <ChartLine
                      key={ticker}
                      data={holdingSeriesData[ticker]}
                      interpolation="monotoneX"
                      style={{ data: { stroke: holdingColorMap[ticker] } }}
                    />
                  ))}
                </ChartGroup>
              </Chart>
            )}
          </div>
        </div>

        {indexView !== 'total' && (
          <div style={{ fontSize: '0.75rem', color: '#8A8D90', marginTop: '0.25rem' }}>
            * TWRR (Time-Weighted Rate of Return) — indice normalisé à 100 au début de la période, insensible aux flux externes
          </div>
        )}
      </CardBody>
    </Card>
  );
}
