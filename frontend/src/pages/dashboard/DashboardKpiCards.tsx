// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Grid, GridItem, Spinner } from '@patternfly/react-core';
import { formatEUR, formatCashBreakdown } from '../../utils/format';
import type { Dashboard, PortfolioCapitalGains } from '../../types';
import { signColor, signPrefix, strategySharePct } from './dashboard.utils';
import './dashboard.css';

/** Row 1: total portfolio, Offensive/Defensive sleeves (share of invested assets) and cash. */
export function DashboardKpiCards({ dashboard }: { dashboard: Dashboard }) {
  const { t } = useTranslation();
  const offPct = strategySharePct(dashboard, dashboard.offensive_eur);
  const defPct = strategySharePct(dashboard, dashboard.defensive_eur);
  return (
    <Grid hasGutter className="dash-row">
      {[
        { label: t('dashboard.totalPortfolio'), val: formatEUR(dashboard.total_eur), sub: '', big: true },
        { label: t('dashboard.offensive'), val: formatEUR(dashboard.offensive_eur), sub: offPct, big: false },
        { label: t('dashboard.defensive'), val: formatEUR(dashboard.defensive_eur), sub: defPct, big: false },
        { label: t('dashboard.availableCash'), val: formatEUR(dashboard.liquidity_eur), sub: formatCashBreakdown(dashboard.cash_by_currency), big: false },
      ].map(({ label, val, sub, big }) => (
        <GridItem span={3} key={label}>
          <Card>
            <CardTitle>{label}</CardTitle>
            <CardBody>
              <span className={big ? 'dash-kpi-value dash-kpi-value--big' : 'dash-kpi-value'}>{val}</span>
              {sub && <span className="dash-kpi-sub">{sub}</span>}
            </CardBody>
          </Card>
        </GridItem>
      ))}
    </Grid>
  );
}

function CapitalGainCard({ title, amount }: { title: string; amount: number | null }) {
  return (
    <GridItem span={3}>
      <Card>
        <CardTitle>{title}</CardTitle>
        {amount === null ? (
          <CardBody><Spinner size="sm" /></CardBody>
        ) : (
          <CardBody>
            <span className="dash-kpi-value" style={{ color: signColor(amount) }}>
              {signPrefix(amount)}
              {formatEUR(amount)}
            </span>
          </CardBody>
        )}
      </Card>
    </GridItem>
  );
}

/** Row 1b: unrealized and realized capital gains, a spinner while loading, nothing if unavailable. */
export function CapitalGainsKpiCards({
  isLoading,
  capitalGains,
}: {
  isLoading: boolean;
  capitalGains: PortfolioCapitalGains | undefined;
}) {
  const { t } = useTranslation();
  if (!isLoading && !capitalGains) return null;
  // While loading, the cards show a spinner even if a previous result is still cached.
  const shown = isLoading ? undefined : capitalGains;
  return (
    <Grid hasGutter className="dash-row">
      <CapitalGainCard
        title={t('dashboard.unrealizedPV')}
        amount={shown?.total_unrealized_pv ?? null}
      />
      <CapitalGainCard
        title={t('dashboard.realizedPV')}
        amount={shown?.total_realized_pv ?? null}
      />
    </Grid>
  );
}
