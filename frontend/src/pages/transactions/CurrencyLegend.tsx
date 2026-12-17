// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { currencyColors, legendCurrencies } from '../../utils/currencyColors';
import './transactions.css';

/** The row-tint legend, for the currencies the listed transactions actually use. */
export default function CurrencyLegend({ currencies }: { currencies: string[] }) {
  const { t } = useTranslation();
  return (
    <div className="tx-legend">
      <span>{t('transactions.currencyLegend')}</span>
      {legendCurrencies(currencies).map((currency) => {
        const { bg, border } = currencyColors(currency);
        return (
          <span key={currency} className="tx-legend-item">
            <span className="tx-legend-swatch" style={{ backgroundColor: bg, border: `1.5px solid ${border}` }} />
            {currency}
          </span>
        );
      })}
    </div>
  );
}
