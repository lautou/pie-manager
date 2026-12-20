// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Content, ContentVariants } from '@patternfly/react-core';
import { ChartDonut, ChartThemeColor } from '@patternfly/react-charts/victory';
import { Treemap, ResponsiveContainer, type TreemapNode as RechartsTreemapNode } from 'recharts';
import { formatEUR } from '../../utils/format';
import type { PoolDashboard } from '../../types';
import { buildDonutData, type DonutDatum, type TreemapNode } from './dashboard.utils';
import { getPoolColor } from '../../utils/poolColors';
import TreemapContent from './TreemapContent';
import './dashboard.css';

/** Donut of the active pools' allocation; clicking a slice selects its pool. */
export function StrategyDonutCard({
  activePools,
  onSelectPool,
}: {
  activePools: PoolDashboard[];
  onSelectPool: (name: string) => void;
}) {
  const { t } = useTranslation();
  const donutData = buildDonutData(activePools);
  const donutColors = activePools.map((p) => getPoolColor(p.name, activePools));
  return (
    <Card className="dash-chart-card">
      <CardTitle>{t('dashboard.allocationByStrategy')}</CardTitle>
      <CardBody className="dash-donut-body">
        <ChartDonut
          data={donutData}
          colorScale={donutColors}
          height={260}
          width={380}
          innerRadius={70}
          labels={({ datum }) => `${datum.x}\n${formatEUR(datum.y)}`}
          legendData={donutData.map((d, i) => ({
            name: d.x,
            symbol: { fill: donutColors[i] },
          }))}
          legendOrientation="vertical"
          legendPosition="right"
          padding={{ bottom: 10, left: 10, right: 140, top: 10 }}
          subTitle={t('dashboard.allocation')}
          title={`${activePools.length} ${t('dashboard.pools')}`}
          themeColor={ChartThemeColor.multi}
          events={[{
            target: 'data',
            eventHandlers: {
              onClick: (_evt: React.SyntheticEvent, props: { datum?: DonutDatum }) => {
                if (props.datum) onSelectPool(props.datum.pool);
                return [];
              },
              onMouseOver: () => [{ target: 'data', mutation: () => ({ style: { cursor: 'pointer', opacity: 0.8 } }) }],
              onMouseOut: () => [{ target: 'data', mutation: () => ({}) }],
            },
          }]}
        />
      </CardBody>
    </Card>
  );
}

/**
 * recharts types a cell's extra data fields (pool, poolColor, pct, see TreemapNode's index
 * signature) as `unknown`; our treemap data always carries them with TreemapContent's types.
 */
function renderTreemapCell(node: RechartsTreemapNode) {
  return <TreemapContent {...(node as ComponentProps<typeof TreemapContent>)} />;
}

/**
 * Treemap of asset weights grouped by pool; clicking an asset selects its ticker. Shows a
 * loading message while the holdings load, and an empty state when no pool holds anything.
 */
export function AssetTreemapCard({
  treemapData,
  isLoading,
  onSelectTicker,
}: {
  treemapData: TreemapNode[];
  isLoading: boolean;
  onSelectTicker: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Card className="dash-chart-card">
      <CardTitle>{t('dashboard.assetWeightByPool')}</CardTitle>
      <CardBody className="dash-treemap-body">
        {isLoading || treemapData.length === 0 ? (
          <Content>
            <Content component={ContentVariants.p}>
              {isLoading ? t('common.loading') : t('dashboard.treemapEmpty')}
            </Content>
          </Content>
        ) : (
          <ResponsiveContainer width="100%" height={250}>
            <Treemap
              data={treemapData}
              dataKey="value"
              aspectRatio={4 / 3}
              content={renderTreemapCell}
              onClick={(data: { depth?: number; name?: string; placeholder?: boolean }) => {
                if (data.depth === 2 && data.name && !data.placeholder) onSelectTicker(data.name);
              }}
            />
          </ResponsiveContainer>
        )}
      </CardBody>
    </Card>
  );
}
