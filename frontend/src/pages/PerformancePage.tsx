// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import {
	PageSection,
	PageSectionVariants,
	Title
} from '@patternfly/react-core';
import { useDailySnapshots, useDailyWithPools, useMonthlySnapshots, useHoldingsAtDate, usePools, useTWRR } from '../api/queries';
import { poolColorMap } from '../utils/poolColors';
import type { DailySnapshot } from '../types';
import IndexChart from '../components/IndexChart';
import type { IndexView, BrushState } from '../components/IndexChart';
import PatrimoineChart from '../components/PatrimoineChart';
import { renderLoadingState } from '../components/QueryStateGuard';
import SnapshotsTable from '../components/SnapshotsTable';
import EtfCompositionModal from '../components/EtfCompositionModal';
import PerformanceSummaryCards from './performance/PerformanceSummaryCards';
import TimeScaleSelector from './performance/TimeScaleSelector';
import HistoricalHoldingsModal from './performance/HistoricalHoldingsModal';
import {
  CHART_PADDING_LEFT, MIN_ZOOM_INDEX_MS, MIN_ZOOM_PATRIMOINE_MS,
  buildIndexChartSeries, clampZoom, defaultScale, downsamplePatrimoine, makeAxisStyle, scaleToDateRange,
  type Period, type ZoomDomain,
} from './performance/performance.utils';
import '../components/charts.css';

export default function PerformancePage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();
  const [indexView, setIndexView] = useState<IndexView>('total');
  const [snapPage, setSnapPage] = useState(1);
  const [selectedSnap, setSelectedSnap] = useState<DailySnapshot | null>(null);
  const [compositionTicker, setCompositionTicker] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState<ZoomDomain | undefined>(defaultScale);
  const [zoomPatrimoine, setZoomPatrimoine] = useState<ZoomDomain | undefined>(defaultScale);
  const [isManuallyZoomedIndex, setIsManuallyZoomedIndex] = useState(false);
  const [isManuallyZoomedPatrimoine, setIsManuallyZoomedPatrimoine] = useState(false);

  // Time scale selector
  const [timeScale, setTimeScale] = useState<Period>('1Y');

  const applyTimeScale = (scale: Period) => {
    const range = scaleToDateRange(scale);
    setTimeScale(scale);
    setZoomIndex(range);
    setZoomPatrimoine(range);
    setIsManuallyZoomedIndex(false);
    setIsManuallyZoomedPatrimoine(false);
  };

  const [brush, setBrush] = useState<BrushState>(null);

  const [visiblePools, setVisiblePools] = useState<Set<string> | null>(null);
  const [visibleStrats, setVisibleStrats] = useState<Set<string> | null>(null);
  const [visiblePositions, setVisiblePositions] = useState<Set<string> | null>(null);

  // Responsive chart width
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(1100);

  const { data: daily,   isLoading: loadingDaily }   = useDailySnapshots(portfolioId!);
  const { data: histHoldings, isLoading: loadingHist } = useHoldingsAtDate(portfolioId!, selectedSnap?.date ?? null);
  const { isLoading: loadingMonthly } = useMonthlySnapshots(portfolioId!);
  const { data: _withPools } = useDailyWithPools(portfolioId!);
  const { data: twrr, isLoading: loadingTWRR } = useTWRR(portfolioId!);
  const { data: pools, isLoading: loadingPools } = usePools(portfolioId!);

  // useMemo must be declared before any early return (Rules of Hooks)
  const sortedDaily = useMemo(
    () => [...(daily ?? [])].sort((a, b) => a.date.localeCompare(b.date)),
    [daily],
  );

  const loading = loadingDaily || loadingMonthly || loadingTWRR || loadingPools;

  // The chart container only mounts once loading is over, so measure it again then
  // (an empty dependency list measured a null ref and never observed the real one).
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return;
    const initial = el.getBoundingClientRect().width;
    if (initial > 0) setChartWidth(Math.floor(initial));
    const ro = new ResizeObserver(([entry]) => setChartWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  if (loading) return renderLoadingState(t('common.loading'));

  const series = buildIndexChartSeries(twrr, zoomIndex);
  const patrimoineData = downsamplePatrimoine(sortedDaily);

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Title headingLevel="h1" size="xl" className="chart-page-title">
        {t('performance.title')}
      </Title>

      {/* ── Valeur patrimoine + TWRR multi-périodes ── */}
      <PerformanceSummaryCards sortedDaily={sortedDaily} twrrTotal={twrr?.total ?? []} timeScale={timeScale} />

      {/* ── Time scale selector (shared between both charts) ── */}
      <TimeScaleSelector timeScale={timeScale} onSelect={applyTimeScale} />

      {/* ── Graphique indice base 100 ── */}
      <IndexChart
        indexView={indexView}
        setIndexView={setIndexView}
        zoomIndex={zoomIndex}
        setZoomIndex={setZoomIndex}
        isManuallyZoomed={isManuallyZoomedIndex}
        setIsManuallyZoomed={setIsManuallyZoomedIndex}
        brush={brush}
        setBrush={setBrush}
        chartWidth={chartWidth}
        chartContainerRef={chartContainerRef}
        timeScale={timeScale}
        scaleToDateRange={scaleToDateRange}
        totalIndexData={series.totalIndexData}
        offIndexData={series.offIndexData}
        defIndexData={series.defIndexData}
        poolSeriesData={series.poolSeriesData}
        holdingSeriesData={series.positionSeriesData}
        holdingColorMap={series.positionColorMap}
        poolColorMap={poolColorMap(Object.keys(series.poolSeriesData), pools)}
        activePools={series.activePools}
        activeHoldingTickers={series.activePositionTickers}
        visiblePools={visiblePools}
        setVisiblePools={setVisiblePools}
        visibleStrats={visibleStrats}
        setVisibleStrats={setVisibleStrats}
        visibleHoldings={visiblePositions}
        setVisibleHoldings={setVisiblePositions}
        makeAxisStyle={makeAxisStyle}
        clampZoom={clampZoom}
        MIN_ZOOM_INDEX_MS={MIN_ZOOM_INDEX_MS}
        CHART_PADDING_LEFT={CHART_PADDING_LEFT}
      />

      {/* ── Graphique patrimoine ── */}
      <PatrimoineChart
        patrimoineData={patrimoineData}
        zoomPatrimoine={zoomPatrimoine}
        setZoomPatrimoine={setZoomPatrimoine}
        isManuallyZoomed={isManuallyZoomedPatrimoine}
        setIsManuallyZoomed={setIsManuallyZoomedPatrimoine}
        brush={brush}
        setBrush={setBrush}
        chartWidth={chartWidth}
        timeScale={timeScale}
        scaleToDateRange={scaleToDateRange}
        makeAxisStyle={makeAxisStyle}
        clampZoom={clampZoom}
        MIN_ZOOM_PATRIMOINE_MS={MIN_ZOOM_PATRIMOINE_MS}
        CHART_PADDING_LEFT={CHART_PADDING_LEFT}
      />

      {/* ── Tableau snapshots journaliers ── */}
      <SnapshotsTable
        sortedDaily={sortedDaily}
        snapPage={snapPage}
        setSnapPage={setSnapPage}
        onRowClick={setSelectedSnap}
      />

      {/* ── Popup positions historiques ── */}
      {selectedSnap && (
        <HistoricalHoldingsModal
          snapshot={selectedSnap}
          holdings={histHoldings}
          loading={loadingHist}
          onClose={() => setSelectedSnap(null)}
          onTickerClick={setCompositionTicker}
        />
      )}
      <EtfCompositionModal ticker={compositionTicker} onClose={() => setCompositionTicker(null)} />
    </PageSection>
  );
}
