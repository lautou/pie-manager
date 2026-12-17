// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Badge, Card, CardBody, CardTitle } from '@patternfly/react-core';
import { formatEUR, formatPct1 } from '../../utils/format';
import type { PoolDashboard, TickerCapitalGains } from '../../types';
import PoolAllocationSection from '../../components/PoolAllocationSection';
import PoolHoldingsTable from './PoolHoldingsTable';
import type { HoldingGroup } from './holdings.utils';
import { sumValueEur } from './poolHoldings.utils';

/** Pool name, strategy badge, total and target vs actual share. */
function PoolCardTitle({ displayName, pool, poolTotal }: {
  displayName: string;
  pool: PoolDashboard | null;
  poolTotal: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="pt-pool-title">
      <span>{displayName}</span>
      {pool && (
        <Badge
          style={{
            backgroundColor:
              pool.strategy === 'Offensive'
                ? 'var(--pf-t--global--color--nonstatus--blue--200)'
                : 'var(--pf-t--global--color--nonstatus--green--200)',
            color: 'var(--pf-t--global--text--color--regular)',
          }}
        >
          {pool.strategy}
        </Badge>
      )}
      <span className="pt-pool-total">
        {formatEUR(poolTotal)}
        {pool && (
          <span className="pt-pool-target">
            · {t('holdings.target')} {formatPct1(pool.target_pct * 100)} · {t('holdings.actual')}{' '}
            {formatPct1(pool.current_pct)}
          </span>
        )}
      </span>
    </div>
  );
}

/** One pool's section of the holdings page: title, positions table and allocation. */
export default function PoolHoldingsCard({ group, displayName, portfolioId, failedTickers, pvMap }: {
  group: HoldingGroup;
  displayName: string;
  portfolioId: string;
  failedTickers: Set<string>;
  pvMap: Map<string, TickerCapitalGains>;
}) {
  return (
    <Card className="pt-mb-15">
      <CardTitle>
        <PoolCardTitle displayName={displayName} pool={group.pool} poolTotal={sumValueEur(group.holdings)} />
      </CardTitle>
      <CardBody>
        <PoolHoldingsTable
          holdings={group.holdings}
          poolName={displayName}
          failedTickers={failedTickers}
          pvMap={pvMap}
        />
        {group.pool && (
          <PoolAllocationSection portfolioId={portfolioId} poolId={group.pool.id} />
        )}
      </CardBody>
    </Card>
  );
}
