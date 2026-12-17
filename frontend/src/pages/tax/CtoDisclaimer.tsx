// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import './tax.css';

/** Names the CTO-flagged brokers the simulation counts (fiscal.py filters on is_cto). */
export default function CtoDisclaimer({ ctoBrokerNames }: { ctoBrokerNames: string[] }) {
  const { t } = useTranslation();
  return (
    <div className="tax-disclaimer">
      {ctoBrokerNames.length > 0
        ? t('taxation.disclaimer', { brokers: ctoBrokerNames.join(', ') })
        : t('taxation.disclaimerNoCto')}
    </div>
  );
}
