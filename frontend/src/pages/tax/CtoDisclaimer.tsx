// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';

/** Names the CTO-flagged brokers the simulation counts (fiscal.py filters on is_cto). */
export default function CtoDisclaimer({ ctoBrokerNames }: { ctoBrokerNames: string[] }) {
  const { t } = useTranslation();
  return (
    <div style={{ marginTop: '0.75rem', fontSize: '0.78rem', color: '#6A6E73' }}>
      {ctoBrokerNames.length > 0
        ? t('taxation.disclaimer', { brokers: ctoBrokerNames.join(', ') })
        : t('taxation.disclaimerNoCto')}
    </div>
  );
}
