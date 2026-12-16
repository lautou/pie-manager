// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { currencyColors, legendCurrencies } from '../../utils/currencyColors';

/** The row-tint legend, for the currencies the listed transactions actually use. */
export default function CurrencyLegend({ currencies }: { currencies: string[] }) {
  const { t } = useTranslation();
  return (
    <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', margin: '0.5rem 0', fontSize: '0.8rem', color: '#6A6E73' }}>
      <span>{t('transactions.currencyLegend')}</span>
      {legendCurrencies(currencies).map((currency) => {
        const { bg, border } = currencyColors(currency);
        return (
          <span key={currency} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
            <span style={{ display: 'inline-block', width: 14, height: 14, backgroundColor: bg, border: `1.5px solid ${border}`, borderRadius: 2 }} />
            {currency}
          </span>
        );
      })}
    </div>
  );
}
