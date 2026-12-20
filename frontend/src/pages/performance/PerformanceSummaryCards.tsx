// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle, Content, ContentVariants, Grid, GridItem,
} from '@patternfly/react-core';
import type { TWRRPoint } from '../../api/queries';
import type { DailySnapshot } from '../../types';
import { formatEUR } from '../../utils/format';
import PeriodGrid from './PeriodGrid';
import { PERIODS } from '../../utils/periods';
import { patrimoineAbsChange, patrimoinePct, twrrPct } from './performance.utils';

/** The two summary cards: the wealth value with its change per period, and the TWRR per period. */
export default function PerformanceSummaryCards({ sortedDaily, twrrTotal, timeScale }: {
  sortedDaily: DailySnapshot[];
  twrrTotal: TWRRPoint[];
  timeScale: string;
}) {
  const { t } = useTranslation();
  return (
    <Grid hasGutter className="chart-summary-grid">
      <GridItem span={6}>
        <Card isFullHeight>
          <CardTitle>{t('performance.patrimoine')}</CardTitle>
          <CardBody>
            {sortedDaily.length > 0 ? (
              <>
                <div className="chart-big-value">
                  {formatEUR(sortedDaily[sortedDaily.length - 1].total_eur)}
                </div>
                <PeriodGrid
                  values={PERIODS.map((p) => patrimoinePct(sortedDaily, p))}
                  absValues={PERIODS.map((p) => patrimoineAbsChange(sortedDaily, p))}
                  timeScale={timeScale}
                />
              </>
            ) : (
              <Content component={ContentVariants.p} className="chart-no-data">{t('performance.noData')}</Content>
            )}
          </CardBody>
        </Card>
      </GridItem>
      <GridItem span={6}>
        <Card isFullHeight>
          <CardTitle>{t('performance.twrrTitle')}</CardTitle>
          <CardBody>
            <PeriodGrid
              values={PERIODS.map((p) => twrrPct(twrrTotal, p))}
              timeScale={timeScale}
            />
            <div className="chart-twrr-note">
              ✅ {t('performance.twrrNote')}
            </div>
          </CardBody>
        </Card>
      </GridItem>
    </Grid>
  );
}
