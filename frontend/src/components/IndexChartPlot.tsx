// SPDX-License-Identifier: AGPL-3.0-or-later
// The index chart's plot: one Victory line chart per view (total, strategies, pools, positions).
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Chart, ChartAxis, ChartGroup, ChartLine, ChartThemeColor,
} from '@patternfly/react-charts/victory';
import { CHART_GRID_STROKE, DEFAULT_SERIES_COLOR, POOL_COLORS } from '../theme/chartPalette';
import {
  DEF_COLOR, OFF_COLOR, holdingValues, indexViewValues, isShown, valueBounds, yDomainFor,
  type IndexChartData, type IndexView,
} from './indexChart.utils';

const depAxisStyle = { tickLabels: { fontSize: 10 }, grid: { stroke: CHART_GRID_STROKE, strokeWidth: 0.5 } };

/** The chart frame every view shares: size, padding, time axis, value axis and zoom container. */
function IndexLineChart({ ariaDesc, chartWidth, yDomain, themeColor, zoomContainer, xAxisProps, children }: {
  ariaDesc: string;
  chartWidth: number;
  yDomain: [number, number];
  themeColor: string;
  zoomContainer: ReactElement;
  xAxisProps: object;
  children: ReactNode;
}) {
  return (
    <Chart
      ariaDesc={ariaDesc}
      height={340} width={chartWidth}
      padding={{ bottom: 70, left: 50, right: 10, top: 10 }}
      domain={{ y: yDomain }}
      themeColor={themeColor}
      containerComponent={zoomContainer}
    >
      <ChartAxis {...xAxisProps} />
      <ChartAxis dependentAxis tickFormat={(y: number) => y.toFixed(0)} style={depAxisStyle} />
      <ChartGroup>
        {children}
      </ChartGroup>
    </Chart>
  );
}

/** The line chart of the current view, or nothing when that view has no data. */
export default function IndexChartPlot({ indexView, data, chartWidth, zoomContainer, xAxisProps }: {
  indexView: IndexView;
  data: IndexChartData;
  chartWidth: number;
  zoomContainer: ReactElement;
  xAxisProps: object;
}) {
  const { t } = useTranslation();
  const {
    totalIndexData, offIndexData, defIndexData, poolSeriesData, holdingSeriesData, holdingColorMap,
    activePools, activeHoldingTickers, visiblePools, visibleStrats, visibleHoldings,
  } = data;
  const frame = { chartWidth, zoomContainer, xAxisProps };
  const indexDomain = yDomainFor(valueBounds(indexViewValues(indexView, data)));

  if (indexView === 'total') {
    return totalIndexData.length > 0 ? (
      <IndexLineChart {...frame} ariaDesc={t('performance.indexChart.ariaTotal')} yDomain={indexDomain} themeColor={ChartThemeColor.green}>
        <ChartLine data={totalIndexData} interpolation="monotoneX" />
      </IndexLineChart>
    ) : null;
  }
  if (indexView === 'strategie') {
    return (offIndexData.length > 0 || defIndexData.length > 0) ? (
      <IndexLineChart {...frame} ariaDesc={t('performance.indexChart.ariaStrategies')} yDomain={indexDomain} themeColor={ChartThemeColor.multi}>
        {isShown(visibleStrats, 'Offensif') && <ChartLine data={offIndexData} interpolation="monotoneX" style={{ data: { stroke: OFF_COLOR } }} />}
        {isShown(visibleStrats, 'Défensif') && <ChartLine data={defIndexData} interpolation="monotoneX" style={{ data: { stroke: DEF_COLOR } }} />}
      </IndexLineChart>
    ) : null;
  }
  if (indexView === 'pools') {
    return Object.keys(poolSeriesData).length > 0 ? (
      <IndexLineChart {...frame} ariaDesc={t('performance.indexChart.ariaPools')} yDomain={indexDomain} themeColor={ChartThemeColor.multi}>
        {activePools.filter((name) => isShown(visiblePools, name)).map((name) => (
          <ChartLine
            key={name}
            data={poolSeriesData[name]}
            interpolation="monotoneX"
            style={{ data: { stroke: POOL_COLORS[name] ?? DEFAULT_SERIES_COLOR } }}
          />
        ))}
      </IndexLineChart>
    ) : null;
  }
  return activeHoldingTickers.length > 0 ? (
    <IndexLineChart {...frame} ariaDesc={t('performance.indexChart.ariaPositions')} yDomain={yDomainFor(valueBounds(holdingValues(data)))} themeColor={ChartThemeColor.multi}>
      {activeHoldingTickers.filter((t) => isShown(visibleHoldings, t)).map((ticker) => (
        <ChartLine
          key={ticker}
          data={holdingSeriesData[ticker]}
          interpolation="monotoneX"
          style={{ data: { stroke: holdingColorMap[ticker] } }}
        />
      ))}
    </IndexLineChart>
  ) : null;
}
