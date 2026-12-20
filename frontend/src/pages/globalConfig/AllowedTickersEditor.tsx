// SPDX-License-Identifier: AGPL-3.0-or-later
/** Two-list allow-list widget for a broker's tradable products (left: available, right: allowed). */
import { useTranslation } from 'react-i18next';
import type { Product } from '../../types';
import type { TradingSettingsEditor } from '../../hooks/useTradingSettingsEditor';
import './globalConfig.css';

interface Props {
  editor: TradingSettingsEditor;
  allProducts: Product[];
}

export default function AllowedTickersEditor({ editor, allProducts }: Props) {
  const { t } = useTranslation();
  const {
    form, setAllowedTickers, tickerFilterLeft, setTickerFilterLeft,
    tickerFilterRight, setTickerFilterRight, tickersAvailable, tickersAllowed, tickersUnknown,
  } = editor;
  // Rendered only inside the open popup, so the form is loaded.
  const selected = form!.allowedTickers;
  const add = (ticker: string) => setAllowedTickers([...selected, ticker]);
  const remove = (ticker: string) => setAllowedTickers(selected.filter(x => x !== ticker));

  return (
    <div className="gc-tickers">
      {/* Left: available products */}
      <div className="gc-tickers-col">
        <div className="gc-tickers-heading">{t('brokers.tickers.available')}</div>
        <input value={tickerFilterLeft} onChange={e => setTickerFilterLeft(e.target.value)} placeholder={t('brokers.tickers.filter')}
          className="gc-tickers-filter" />
        <div className="gc-tickers-list">
          {tickersAvailable.map(p => (
            <div key={p.ticker} onClick={() => add(p.ticker)} title={t('brokers.tickers.clickToAllow')}
              className="gc-tickers-item">
              {p.ticker} <span className="gc-tickers-item-name">{p.name}</span>
            </div>
          ))}
          {tickersAvailable.length === 0 && (
            <div className="gc-tickers-empty">{tickerFilterLeft ? t('brokers.tickers.noResult') : t('brokers.tickers.allAllowed')}</div>
          )}
        </div>
        <button type="button" onClick={() => setAllowedTickers([...selected, ...allProducts.filter(p => !selected.includes(p.ticker)).map(p => p.ticker)])}
          className="gc-tickers-bulk">
          {t('brokers.tickers.allowAll')} →
        </button>
      </div>
      {/* Right: allowed products */}
      <div className="gc-tickers-col">
        <div className="gc-tickers-heading gc-tickers-heading-allowed">{t('brokers.tickers.allowed', { count: selected.length })}</div>
        <input value={tickerFilterRight} onChange={e => setTickerFilterRight(e.target.value)} placeholder={t('brokers.tickers.filter')}
          className="gc-tickers-filter" />
        <div className="gc-tickers-list">
          {tickersAllowed.map(p => (
            <div key={p.ticker} onClick={() => remove(p.ticker)} title={t('brokers.tickers.clickToRemove')}
              className="gc-tickers-item gc-tickers-item-allowed">
              {p.ticker} <span className="gc-tickers-item-name">{p.name}</span>
            </div>
          ))}
          {tickersUnknown.filter(tk => !tickerFilterRight || tk.includes(tickerFilterRight.toUpperCase())).map(tk => (
            <div key={tk} onClick={() => remove(tk)} title={t('brokers.tickers.unknownClickToRemove')}
              className="gc-tickers-item gc-tickers-item-unknown">
              {tk} <span className="gc-tickers-item-unknown-label">{t('brokers.tickers.unknown')}</span>
            </div>
          ))}
          {selected.length === 0 && (
            <div className="gc-tickers-empty">{t('brokers.tickers.noneMeansAll')}</div>
          )}
        </div>
        <button type="button" onClick={() => setAllowedTickers([])}
          className="gc-tickers-bulk">
          ← {t('brokers.tickers.removeAll')}
        </button>
      </div>
    </div>
  );
}
