// SPDX-License-Identifier: AGPL-3.0-or-later
/** Two-list allow-list widget for a broker's tradable products (left: available, right: allowed). */
import { useTranslation } from 'react-i18next';
import type { Product } from '../../types';
import type { CommissionEditor } from './commissionEditActions';

interface Props {
  editor: CommissionEditor;
  allProducts: Product[];
}

const columnSt: React.CSSProperties = { flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 4 };
const filterSt: React.CSSProperties = { width: '100%', padding: '3px 6px', border: '1px solid #ddd', borderRadius: 4, fontSize: '0.82rem', boxSizing: 'border-box' };
const listSt: React.CSSProperties = { border: '1px solid #ccc', borderRadius: 4, overflowY: 'auto', maxHeight: 220, minHeight: 120, background: '#fafafa' };
const itemSt: React.CSSProperties = { padding: '3px 8px', cursor: 'pointer', fontSize: '0.82rem', fontFamily: 'monospace', borderBottom: '1px solid #f0f0f0', userSelect: 'none' };
const itemNameSt: React.CSSProperties = { color: '#6A6E73', fontFamily: 'sans-serif', fontSize: '0.75rem' };
const emptySt: React.CSSProperties = { padding: '6px 8px', color: '#aaa', fontSize: '0.8rem' };
const bulkBtnSt: React.CSSProperties = { fontSize: '0.75rem', padding: '2px 8px', border: '1px solid #ccc', borderRadius: 4, cursor: 'pointer', background: '#f5f5f5', alignSelf: 'flex-start' };

export default function AllowedTickersEditor({ editor, allProducts }: Props) {
  const { t } = useTranslation();
  const {
    selectedTickers, setSelectedTickers, tickerFilterLeft, setTickerFilterLeft,
    tickerFilterRight, setTickerFilterRight,
    tickersAvailable, tickersAllowed, tickersUnknown, addTicker, removeTicker,
  } = editor;

  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
      {/* Gauche : produits disponibles */}
      <div style={columnSt}>
        <div style={{ fontSize: '0.75rem', color: '#6A6E73', fontWeight: 600 }}>{t('brokers.tickers.available')}</div>
        <input value={tickerFilterLeft} onChange={e => setTickerFilterLeft(e.target.value)} placeholder={t('brokers.tickers.filter')}
          style={filterSt} />
        <div style={listSt}>
          {tickersAvailable.map(p => (
            <div key={p.ticker} onClick={() => addTicker(p.ticker)} title={t('brokers.tickers.clickToAllow')}
              style={itemSt}>
              {p.ticker} <span style={itemNameSt}>{p.name}</span>
            </div>
          ))}
          {tickersAvailable.length === 0 && (
            <div style={emptySt}>{tickerFilterLeft ? t('brokers.tickers.noResult') : t('brokers.tickers.allAllowed')}</div>
          )}
        </div>
        <button type="button" onClick={() => setSelectedTickers(prev => [...prev, ...allProducts.filter(p => !prev.includes(p.ticker)).map(p => p.ticker)])}
          style={bulkBtnSt}>
          {t('brokers.tickers.allowAll')} →
        </button>
      </div>
      {/* Droite : produits autorisés */}
      <div style={columnSt}>
        <div style={{ fontSize: '0.75rem', color: '#0066CC', fontWeight: 600 }}>{t('brokers.tickers.allowed', { count: selectedTickers.length })}</div>
        <input value={tickerFilterRight} onChange={e => setTickerFilterRight(e.target.value)} placeholder={t('brokers.tickers.filter')}
          style={filterSt} />
        <div style={listSt}>
          {tickersAllowed.map(p => (
            <div key={p.ticker} onClick={() => removeTicker(p.ticker)} title={t('brokers.tickers.clickToRemove')}
              style={{ ...itemSt, background: '#E7F3FF' }}>
              {p.ticker} <span style={itemNameSt}>{p.name}</span>
            </div>
          ))}
          {tickersUnknown.filter(tk => !tickerFilterRight || tk.includes(tickerFilterRight.toUpperCase())).map(tk => (
            <div key={tk} onClick={() => removeTicker(tk)} title={t('brokers.tickers.unknownClickToRemove')}
              style={{ ...itemSt, background: '#FAEAE8' }}>
              {tk} <span style={{ color: '#C9190B', fontFamily: 'sans-serif', fontSize: '0.75rem' }}>{t('brokers.tickers.unknown')}</span>
            </div>
          ))}
          {selectedTickers.length === 0 && (
            <div style={emptySt}>{t('brokers.tickers.noneMeansAll')}</div>
          )}
        </div>
        <button type="button" onClick={() => setSelectedTickers([])}
          style={bulkBtnSt}>
          ← {t('brokers.tickers.removeAll')}
        </button>
      </div>
    </div>
  );
}
