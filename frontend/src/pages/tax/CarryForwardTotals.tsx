// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Title } from '@patternfly/react-core';
import { formatEUR } from '../../utils/format';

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
    <div
      style={{
        marginTop: '1.5rem',
        padding: '1rem',
        background: '#f9f9f9',
        borderRadius: 6,
        border: '1px solid #ddd',
      }}
    >
      <Title headingLevel="h2" size="md" style={{ marginBottom: '0.5rem' }}>
        {t('capitalGains.summary')}
      </Title>
      <div style={{ display: 'flex', gap: '2rem' }}>
        <div>
          <strong>{t('taxation.totalDeclared')}&nbsp;:</strong>{' '}
          <span data-testid="total-declared" style={{ color: '#c00', fontWeight: 600 }}>
            {formatEUR(totalDeclared)}
          </span>
        </div>
        <div>
          <strong>{t('taxation.totalRemaining')}&nbsp;:</strong>{' '}
          <span data-testid="total-remaining" style={{ color: '#c00', fontWeight: 600 }}>
            {formatEUR(totalRemaining)}
          </span>
        </div>
      </div>
    </div>
  );
}
