// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Title } from '@patternfly/react-core';
import { formatEUR } from '../../utils/format';
import './tax.css';

/** Summary box: total declared and total still to offset (active rows only). */
export default function CarryForwardTotals({
  totalDeclared,
  totalRemaining,
}: {
  totalDeclared: number;
  totalRemaining: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="tax-totals">
      <Title headingLevel="h2" size="md" className="tax-totals-title">
        {t('capitalGains.summary')}
      </Title>
      <div className="tax-totals-row">
        <div>
          <strong>{t('taxation.totalDeclared')}&nbsp;:</strong>{' '}
          <span data-testid="total-declared" className="tax-total-amount">
            {formatEUR(totalDeclared)}
          </span>
        </div>
        <div>
          <strong>{t('taxation.totalRemaining')}&nbsp;:</strong>{' '}
          <span data-testid="total-remaining" className="tax-total-amount">
            {formatEUR(totalRemaining)}
          </span>
        </div>
      </div>
    </div>
  );
}
