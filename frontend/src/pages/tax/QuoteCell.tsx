// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { formatDate, formatUnitPrice, localDateStr } from '../../utils/format';
import { quoteAgeDays, STALE_QUOTE_DAYS } from '../../utils/lossHarvesting';
import type { FiscalLossCandidate } from '../../api/queries';
import './tax.css';

/** The quote a loss estimate is based on: native price (what goes into the broker's
 * order form), its EUR equivalent when not EUR, and its date, flagged when stale. */
export default function QuoteCell({ candidate }: { candidate: FiscalLossCandidate }) {
  const { t } = useTranslation();
  const isStale = quoteAgeDays(candidate.price_date, localDateStr()) > STALE_QUOTE_DAYS;
  return (
    <>
      <strong>{formatUnitPrice(candidate.price, candidate.price_currency)}</strong>
      {candidate.price_currency !== 'EUR' && (
        <span className="tax-subtle"> (≈ {formatUnitPrice(candidate.price_eur)})</span>
      )}
      <div
        className={isStale ? 'tax-quote-date tax-quote-date--stale' : 'tax-quote-date'}
        title={isStale ? t('taxation.quoteStale', { days: STALE_QUOTE_DAYS }) : undefined}
      >
        {t('taxation.quoteDate', { date: formatDate(candidate.price_date) })}
      </div>
    </>
  );
}
