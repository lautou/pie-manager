// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Gallery, GalleryItem } from '@patternfly/react-core';
import { formatEUR, formatPct1 } from '../../utils/format';
import type { Dashboard } from '../../types';

/** Share of the invested value, as shown under a strategy KPI ('–' when nothing is invested). */
function investedShare(amount: number, investedEur: number): string {
  return investedEur > 0 ? formatPct1(amount / investedEur * 100) : '–';
}

/** Uninvested cash, shown above the pool groups. */
export function HoldingsCashCard({ liquidityEur }: { liquidityEur: number }) {
  const { t } = useTranslation();
  return (
    <Card className="pt-cash-card">
      <CardTitle>{t('dashboard.availableCash')}</CardTitle>
      <CardBody>
        <div className="pt-cash-row">
          <span className="pt-kpi-large">
            {formatEUR(liquidityEur)}
          </span>
          <span className="pt-note">
            {t('holdings.cashNotInvested')}
          </span>
        </div>
      </CardBody>
    </Card>
  );
}

/** Portfolio total, Offensive/Defensive split and invested holdings total. */
export default function HoldingsKpiCards({ dashboard, investedTotal }: {
  dashboard: Dashboard;
  investedTotal: number;
}) {
  const { t } = useTranslation();
  return (
    <Gallery hasGutter minWidths={{ default: '180px' }} className="pt-kpis">
      <GalleryItem>
        <Card>
          <CardTitle>{t('dashboard.totalPortfolio')}</CardTitle>
          <CardBody>
            <span className="pt-holdings-total">
              {formatEUR(dashboard.total_eur)}
            </span>
          </CardBody>
        </Card>
      </GalleryItem>
      <GalleryItem>
        <Card>
          <CardTitle>{t('dashboard.offensive')}</CardTitle>
          <CardBody>
            <span className="pt-kpi-value">
              {formatEUR(dashboard.offensive_eur)}
            </span>
            <div className="pt-kpi-sub">
              {investedShare(dashboard.offensive_eur, dashboard.invested_eur)}
            </div>
          </CardBody>
        </Card>
      </GalleryItem>
      <GalleryItem>
        <Card>
          <CardTitle>{t('dashboard.defensive')}</CardTitle>
          <CardBody>
            <span className="pt-kpi-value">
              {formatEUR(dashboard.defensive_eur)}
            </span>
            <div className="pt-kpi-sub">
              {investedShare(dashboard.defensive_eur, dashboard.invested_eur)}
            </div>
          </CardBody>
        </Card>
      </GalleryItem>
      <GalleryItem>
        <Card>
          <CardTitle>{t('holdings.investedHoldings')}</CardTitle>
          <CardBody>
            <span className="pt-kpi-value">
              {formatEUR(investedTotal)}
            </span>
          </CardBody>
        </Card>
      </GalleryItem>
    </Gallery>
  );
}
