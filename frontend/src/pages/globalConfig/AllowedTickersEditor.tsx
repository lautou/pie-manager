// SPDX-License-Identifier: AGPL-3.0-or-later
/** Two-list allow-list widget for a broker's tradable products (left: available, right: allowed). */
import { useTranslation } from 'react-i18next';
import type { Product } from '../../types';
import type { CommissionEditor } from './commissionEditActions';
import './globalConfig.css';

interface Props {
  editor: CommissionEditor;
  allProducts: Product[];
}

export default function AllowedTickersEditor({ editor, allProducts }: Props) {
  const { t } = useTranslation();
  const {
    selectedTickers, setSelectedTickers, tickerFilterLeft, setTickerFilterLeft,
    tickerFilterRight, setTickerFilterRight,
    tickersAvailable, tickersAllowed, tickersUnknown, addTicker, removeTicker,
  } = editor;

  return (
    <div className="gc-tickers">
      {/* Gauche : produits disponibles */}
      <div className="gc-tickers-col">
        <div className="gc-tickers-heading">{t('brokers.tickers.available')}</div>
        <input value={tickerFilterLeft} onChange={e => setTickerFilterLeft(e.target.value)} placeholder={t('brokers.tickers.filter')}
          className="gc-tickers-filter" />
        <div className="gc-tickers-list">
          {tickersAvailable.map(p => (
            <div key={p.ticker} onClick={() => addTicker(p.ticker)} title={t('brokers.tickers.clickToAllow')}
              className="gc-tickers-item">
              {p.ticker} <span className="gc-tickers-item-name">{p.name}</span>
            </div>
          ))}
          {tickersAvailable.length === 0 && (
            <div className="gc-tickers-empty">{tickerFilterLeft ? t('brokers.tickers.noResult') : t('brokers.tickers.allAllowed')}</div>
          )}
        </div>
        <button type="button" onClick={() => setSelectedTickers(prev => [...prev, ...allProducts.filter(p => !prev.includes(p.ticker)).map(p => p.ticker)])}
          className="gc-tickers-bulk">
          {t('brokers.tickers.allowAll')} →
        </button>
      </div>
      {/* Droite : produits autorisés */}
      <div className="gc-tickers-col">
        <div className="gc-tickers-heading gc-tickers-heading-allowed">{t('brokers.tickers.allowed', { count: selectedTickers.length })}</div>
        <input value={tickerFilterRight} onChange={e => setTickerFilterRight(e.target.value)} placeholder={t('brokers.tickers.filter')}
          className="gc-tickers-filter" />
        <div className="gc-tickers-list">
          {tickersAllowed.map(p => (
            <div key={p.ticker} onClick={() => removeTicker(p.ticker)} title={t('brokers.tickers.clickToRemove')}
              className="gc-tickers-item gc-tickers-item-allowed">
              {p.ticker} <span className="gc-tickers-item-name">{p.name}</span>
            </div>
          ))}
          {tickersUnknown.filter(tk => !tickerFilterRight || tk.includes(tickerFilterRight.toUpperCase())).map(tk => (
            <div key={tk} onClick={() => removeTicker(tk)} title={t('brokers.tickers.unknownClickToRemove')}
              className="gc-tickers-item gc-tickers-item-unknown">
              {tk} <span className="gc-tickers-item-unknown-label">{t('brokers.tickers.unknown')}</span>
            </div>
          ))}
          {selectedTickers.length === 0 && (
            <div className="gc-tickers-empty">{t('brokers.tickers.noneMeansAll')}</div>
          )}
        </div>
        <button type="button" onClick={() => setSelectedTickers([])}
          className="gc-tickers-bulk">
          ← {t('brokers.tickers.removeAll')}
        </button>
      </div>
    </div>
  );
}
