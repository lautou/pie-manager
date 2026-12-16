// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Content, ContentVariants } from '@patternfly/react-core';
import { ChartDonut, ChartThemeColor } from '@patternfly/react-charts/victory';
import { Treemap, ResponsiveContainer } from 'recharts';
import { formatEUR } from '../../utils/format';
import type { PoolDashboard } from '../../types';
import { buildDonutData, getPoolColor, poolNameFromDonutLabel, type TreemapNode } from './dashboard.utils';
import TreemapContent from './TreemapContent';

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
    <Card style={{ height: 320 }}>
      <CardTitle>{t('dashboard.allocationByStrategy')}</CardTitle>
      <CardBody style={{ display: 'flex', justifyContent: 'center' }}>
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
              onClick: (_evt: React.SyntheticEvent, props: { datum?: { x?: string } }) => {
                const poolName = poolNameFromDonutLabel(props.datum?.x);
                if (poolName) onSelectPool(poolName);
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

/** Treemap of asset weights grouped by pool; clicking an asset selects its ticker. */
export function AssetTreemapCard({
  treemapData,
  onSelectTicker,
}: {
  treemapData: TreemapNode[];
  onSelectTicker: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Card style={{ height: 320 }}>
      <CardTitle>{t('dashboard.assetWeightByPool')}</CardTitle>
      <CardBody style={{ paddingTop: 4 }}>
        {treemapData.length === 0 ? (
          <Content>
            <Content component={ContentVariants.p}>{t('common.loading')}</Content>
          </Content>
        ) : (
          <ResponsiveContainer width="100%" height={250}>
            <Treemap
              data={treemapData}
              dataKey="value"
              aspectRatio={4 / 3}
              content={TreemapContent as any}
              onClick={(data: { depth?: number; name?: string }) => {
                /* v8 ignore next -- @preserve */
                if (data.depth === 2 && data.name) onSelectTicker(data.name);
              }}
            />
          </ResponsiveContainer>
        )}
      </CardBody>
    </Card>
  );
}
