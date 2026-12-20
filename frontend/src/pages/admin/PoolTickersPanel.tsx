// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@patternfly/react-core';
import type { Pool, Product } from '../../types';
import { ui } from '../../theme/uiColors';
import { availablePoolProducts } from './admin.utils';

/**
 * The edited pool's products, removable, and a search to add products not yet in it. Each add
 * or remove is saved at once, independently of the pool form's Save button. `onAdd`/`onRemove`
 * resolve to an error message, shown here, or null on success (an add then clears the search).
 * The panel remounts with each pool popup, so an error never outlives the popup it came from.
 */
export default function PoolTickersPanel({ pool, poolProducts, products, onAdd, onRemove }: {
  pool: Pool;
  poolProducts: { ticker: string }[];
  products: Product[];
  onAdd: (ticker: string) => Promise<string | null>;
  onRemove: (ticker: string) => Promise<string | null>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const available = availablePoolProducts(products, poolProducts, search);
  const add = async (ticker: string) => {
    const failure = await onAdd(ticker);
    setError(failure);
    if (!failure) setSearch('');
  };
  const remove = async (ticker: string) => setError(await onRemove(ticker));

  return (
    <div className="adm-tickers-panel">
      <strong className="adm-strong">{t('admin.poolAssetsTitle', { name: pool.name })}</strong>
      <p className="adm-hint">{t('pools.productsSavedImmediately')}</p>
      {error && <Alert variant="danger" isInline title={error} className="adm-alert-below" />}

      {/* Current tickers */}
      {poolProducts.length === 0
        ? <p className="adm-empty">{t('dashboard.noPositionInPool')}</p>
        : <div className="adm-chips">
            {poolProducts.map(pp => (
              <span key={pp.ticker} className="adm-chip">
                {pp.ticker}
                <button onClick={() => remove(pp.ticker)}
                  className="adm-chip-remove">×</button>
              </span>
            ))}
          </div>
      }

      {/* Add ticker search */}
      <div className="adm-search-row">
        <input placeholder={t('pools.searchTicker')} value={search} onChange={e => setSearch(e.target.value)}
          className="adm-input adm-input-grow" />
      </div>
      {search && available.length > 0 && (
        <div className="adm-results">
          {available.map(p => (
            <div key={p.ticker} onClick={() => add(p.ticker)}
              className="adm-result"
              onMouseEnter={e => (e.currentTarget.style.background = ui.background.secondary)}
              onMouseLeave={e => (e.currentTarget.style.background = '')}>
              <span><strong>{p.ticker}</strong> — {p.name}</span>
              <span className="adm-add-hint">+ {t('pools.addTicker')}</span>
            </div>
          ))}
        </div>
      )}
      {search && available.length === 0 && (
        <p className="adm-empty-search">{t('admin.noAvailableAssets', { search })}</p>
      )}
    </div>
  );
}
