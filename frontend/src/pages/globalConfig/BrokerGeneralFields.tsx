// SPDX-License-Identifier: AGPL-3.0-or-later
/** The broker popup's General tab: name, currencies, color, CTO flag, default fees, portfolios. */
import { useTranslation } from 'react-i18next';
import type { Product, User } from '../../types';
import { toggled, type BrokerFormProps } from './globalConfig.utils';
import './globalConfig.css';

interface Props extends BrokerFormProps {
  feeProducts: Product[];
  portfolios: User[];
}

export default function BrokerGeneralFields({ form, update, feeProducts, portfolios }: Props) {
  const { t } = useTranslation();
  return (
    <div className="gc-form-stack">
      <div>
        <label htmlFor="broker-name" className="gc-label">{t('brokers.fields.name')} <span className="gc-required">*</span></label>
        <input id="broker-name" value={form.name} onChange={e => update({ name: e.target.value })} className="gc-input gc-input-full" />
      </div>
      <div>
        <label htmlFor="broker-currency" className="gc-label">{t('brokers.fields.currency')}</label>
        <input id="broker-currency" value={form.currency} onChange={e => update({ currency: e.target.value.toUpperCase() })} maxLength={3} className="gc-input gc-input-w80" />
      </div>
      <div>
        <label htmlFor="broker-cash-currencies" className="gc-label gc-label-with-help">{t('brokers.fields.cashCurrencies')}</label>
        <div className="gc-help">{t('brokers.fields.cashCurrenciesHelp')}</div>
        <input id="broker-cash-currencies" value={form.cash_currencies} placeholder="USD, GBP" onChange={e => update({ cash_currencies: e.target.value.toUpperCase() })} className="gc-input gc-input-w200" />
      </div>
      <div>
        <label className="gc-label">{t('brokers.fields.color')}</label>
        <div className="gc-color-row">
          <input type="color" value={form.color} onChange={e => update({ color: e.target.value })} className="gc-color-input" />
          <span className="gc-color-value">{form.color}</span>
        </div>
      </div>
      <div>
        <label className="gc-check-label">
          <input type="checkbox" checked={form.is_cto} onChange={e => update({ is_cto: e.target.checked })} />
          {t('brokers.fields.isCtoLabel')}
        </label>
        <div className="gc-cto-help">{t('brokers.fields.isCtoHelp')}</div>
      </div>
      <div>
        <label className="gc-label gc-label-with-help">{t('brokers.fields.defaultFees')}</label>
        <div className="gc-help">{t('brokers.fields.defaultFeesHelp')}</div>
        <div className="gc-fee-list">
          {feeProducts.map(p => (
            <label key={p.ticker} className="gc-fee-option">
              <input type="checkbox" checked={form.default_fee_tickers.includes(p.ticker)}
                onChange={() => update({ default_fee_tickers: toggled(form.default_fee_tickers, p.ticker) })} />
              <span className="gc-mono">{p.ticker}</span>
              <span className="gc-subtle">{p.name}</span>
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className="gc-label">{t('common.portfolio')}</label>
        <div className="gc-portfolio-options">
          {portfolios.map(p => (
            <label key={p.id} className="gc-portfolio-option">
              <input type="checkbox" checked={form.portfolio_ids.includes(p.id)}
                onChange={() => update({ portfolio_ids: toggled(form.portfolio_ids, p.id) })} />
              {p.name}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
