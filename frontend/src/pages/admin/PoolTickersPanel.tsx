// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import type { Pool, Product } from '../../types';
import { ui } from '../../theme/uiColors';

/** The selected pool's tickers, removable, and a search to add products not yet in it. */
export default function PoolTickersPanel({
  pool, poolProducts, availableProducts, tickerSearch, onSearchChange, onAdd, onRemove, onClose,
}: {
  pool: Pool;
  poolProducts: { ticker: string }[];
  availableProducts: Product[];
  tickerSearch: string;
  onSearchChange: (search: string) => void;
  onAdd: (ticker: string) => void;
  onRemove: (ticker: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="adm-tickers-panel">
      <div className="adm-toolbar">
        <strong className="adm-strong">{t('admin.poolAssetsTitle', { name: pool.name })}</strong>
        <button onClick={onClose} className="adm-close-btn">✕</button>
      </div>

      {/* Current tickers */}
      {poolProducts.length === 0
        ? <p className="adm-empty">{t('dashboard.noPositionInPool')}</p>
        : <div className="adm-chips">
            {poolProducts.map(pp => (
              <span key={pp.ticker} className="adm-chip">
                {pp.ticker}
                <button onClick={() => onRemove(pp.ticker)}
                  className="adm-chip-remove">×</button>
              </span>
            ))}
          </div>
      }

      {/* Add ticker search */}
      <div className="adm-search-row">
        <input placeholder={t('pools.searchTicker')} value={tickerSearch} onChange={e => onSearchChange(e.target.value)}
          className="adm-input adm-input-grow" />
      </div>
      {tickerSearch && availableProducts.length > 0 && (
        <div className="adm-results">
          {availableProducts.map(p => (
            <div key={p.ticker} onClick={() => onAdd(p.ticker)}
              className="adm-result"
              onMouseEnter={e => (e.currentTarget.style.background = ui.background.secondary)}
              onMouseLeave={e => (e.currentTarget.style.background = '')}>
              <span><strong>{p.ticker}</strong> — {p.name}</span>
              <span className="adm-add-hint">+ {t('pools.addTicker')}</span>
            </div>
          ))}
        </div>
      )}
      {tickerSearch && availableProducts.length === 0 && (
        <p className="adm-empty-search">{t('admin.noAvailableAssets', { search: tickerSearch })}</p>
      )}
    </div>
  );
}
