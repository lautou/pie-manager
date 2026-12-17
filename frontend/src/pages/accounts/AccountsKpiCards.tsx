// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Grid, GridItem } from '@patternfly/react-core';
import { formatEUR } from '../../utils/format';

/** Portfolio total, total cash and total securities across every account. */
export default function AccountsKpiCards({ grandTotal, grandTotalCash, grandTotalPositions }: {
  grandTotal: number;
  grandTotalCash: number;
  grandTotalPositions: number;
}) {
  const { t } = useTranslation();
  return (
    <Grid hasGutter className="pt-mb-15">
      <GridItem span={4}>
        <Card>
          <CardTitle>{t('dashboard.totalPortfolio')}</CardTitle>
          <CardBody>
            <span className="pt-kpi-total">{formatEUR(grandTotal)}</span>
          </CardBody>
        </Card>
      </GridItem>
      <GridItem span={4}>
        <Card>
          <CardTitle>{t('accountsSummary.totalCash')}</CardTitle>
          <CardBody>
            <span className="pt-kpi-value">{formatEUR(grandTotalCash)}</span>
          </CardBody>
        </Card>
      </GridItem>
      <GridItem span={4}>
        <Card>
          <CardTitle>{t('accountsSummary.totalSecurities')}</CardTitle>
          <CardBody>
            <span className="pt-kpi-value">{formatEUR(grandTotalPositions)}</span>
          </CardBody>
        </Card>
      </GridItem>
    </Grid>
  );
}
