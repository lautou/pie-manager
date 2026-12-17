// SPDX-License-Identifier: AGPL-3.0-or-later
// "ECB rate" button next to a transaction's exchange rate field: on click only, fills the field
// with the ECB reference rate of the transaction's date (the last business day before, on a
// weekend or holiday) and says which day it comes from. The broker's own rate always wins
// when the statement shows one (see CLAUDE.md, "Exchange rate").
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import { fetchEcbRate } from '../api/queries';
import { extractApiErrorMessage } from '../utils/errors';
import { formatDate, formatNativeCurrency } from '../utils/format';
import '../pages/transactions/transactions.css';

// ECB reference rates carry at most 4 decimals (1.1805 USD, 173.92 JPY)
const ECB_VALUE_DECIMALS = 4;

interface Props {
  currency: string;
  date: string;
  onRate: (rate: number) => void;
}

export default function EcbRateButton({ currency, date, onRate }: Props) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null);

  const handleClick = async () => {
    setLoading(true);
    setNote(null);
    try {
      const found = await fetchEcbRate(currency, date);
      onRate(found.rate);
      setNote({
        text: t('transactions.ecbRateNote', {
          date: formatDate(found.ecb_date),
          amount: formatNativeCurrency(found.ecb_value, currency, ECB_VALUE_DECIMALS, 0),
        }),
        isError: false,
      });
    } catch (err) {
      setNote({ text: extractApiErrorMessage(err, t('transactions.ecbRateError')), isError: true });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="tx-ecb">
      <Button variant="link" isInline size="sm" onClick={handleClick} isDisabled={loading || !currency || !date}>
        {t('transactions.ecbRate')}
      </Button>
      {note && (
        <div className={note.isError ? 'tx-ecb-note tx-ecb-note--error' : 'tx-ecb-note'}>{note.text}</div>
      )}
    </div>
  );
}
