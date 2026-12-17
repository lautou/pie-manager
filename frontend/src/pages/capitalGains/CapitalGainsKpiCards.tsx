// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Gallery, GalleryItem } from '@patternfly/react-core';
import { formatEUR, formatPct1, formatDate } from '../../utils/format';
import { pvColor } from '../../utils/pv';

/** Section B — total unrealized gain (on cost basis) and total realized gain (since when). */
export default function CapitalGainsKpiCards({ totalUnrealized, totalRealized, totalCost, earliestEventDate }: {
  totalUnrealized: number;
  totalRealized: number;
  totalCost: number;
  earliestEventDate: string | null;
}) {
  const { t } = useTranslation();
  const pct = totalCost !== 0 ? (totalUnrealized / totalCost) * 100 : undefined;
  return (
    <Gallery hasGutter minWidths={{ default: '220px' }} className="pt-kpis">
      <GalleryItem>
        <Card className="pt-cg-card--unrealized">
          <CardTitle>{t('capitalGains.totalUnrealizedPV')}</CardTitle>
          <CardBody>
            <div className="pt-kpi-large" style={{ color: pvColor(totalUnrealized) }}>
              {totalUnrealized > 0 ? '+' : ''}{formatEUR(totalUnrealized)}
            </div>
            {pct !== undefined && (
              <div className="pt-cg-kpi-sub" style={{ color: pvColor(pct) }}>
                {formatPct1(pct, true)} {t('capitalGains.onCostBasis')}
              </div>
            )}
          </CardBody>
        </Card>
      </GalleryItem>
      <GalleryItem>
        <Card className="pt-cg-card--realized">
          <CardTitle>{t('capitalGains.totalRealizedPV')}</CardTitle>
          <CardBody>
            <div className="pt-kpi-large" style={{ color: pvColor(totalRealized) }}>
              {totalRealized > 0 ? '+' : ''}{formatEUR(totalRealized)}
            </div>
            {earliestEventDate && (
              <div className="pt-cg-since">
                {t('capitalGains.sinceDate', { date: formatDate(earliestEventDate) })}
              </div>
            )}
          </CardBody>
        </Card>
      </GalleryItem>
    </Gallery>
  );
}
