// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import type { Pool, PoolListItem } from '../../types';
import { useColumnSort, byValue } from '../../hooks/useColumnSort';
import { DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';
import { poolSortValue, type PoolSortCol } from './admin.utils';

/**
 * Sortable pools table with each pool's product count (an empty pool is flagged). Clicking a row
 * does the same as its ✏️ button: it opens the pool's edit form, products included.
 */
export default function PoolsTable({ pools, selectedPoolId, onEdit, onDelete }: {
  pools: PoolListItem[];
  selectedPoolId: number | undefined;
  onEdit: (p: Pool) => void;
  onDelete: (p: Pool) => void;
}) {
  const { t } = useTranslation();
  const { sorted: sortedPools, toggle: togglePool, indicator: poolInd, thStyle: poolTh } =
    useColumnSort<PoolListItem, PoolSortCol>(pools, byValue(poolSortValue), 'name');

  return (
    <table className="adm-table">
      <thead>
        <tr className="adm-thead-row">
          <th style={poolTh('name')} onClick={() => togglePool('name')}>{t('pools.fields.name')}{poolInd('name')}</th>
          <th style={poolTh('strategy')} onClick={() => togglePool('strategy')}>{t('pools.fields.strategy')}{poolInd('strategy')}</th>
          <th style={poolTh('target_pct')} onClick={() => togglePool('target_pct')}>{t('pools.fields.target')}{poolInd('target_pct')}</th>
          <th style={poolTh('product_count')} onClick={() => togglePool('product_count')}>{t('pools.fields.products')}{poolInd('product_count')}</th>
          <th style={poolTh('is_active')} onClick={() => togglePool('is_active')}>{t('pools.fields.active')}{poolInd('is_active')}</th>
          <th className="adm-th-plain"></th>
        </tr>
      </thead>
      <tbody>
        {sortedPools.map((p) => (
          <tr key={p.id} onClick={() => onEdit(p)} title={t('pools.editHint')}
            className={selectedPoolId === p.id ? 'adm-pool-row adm-pool-row-selected' : 'adm-pool-row'}>
            <td className="adm-td adm-td-name">
              <span className="adm-dot adm-dot-pool" style={{ backgroundColor: p.color ?? DEFAULT_SERIES_COLOR }} />
              {p.name}
            </td>
            <td className="adm-td">
              <span className={p.strategy === 'Offensive' ? 'adm-strategy adm-strategy-offensive' : 'adm-strategy adm-strategy-defensive'}>{p.strategy}</span>
            </td>
            <td className="adm-td">{Math.round(p.target_pct * 100)}%</td>
            <td className="adm-td">
              {p.product_count === 0
                ? <span className="adm-pool-empty" title={t('pools.noProducts')}>⚠️ 0</span>
                : p.product_count}
            </td>
            <td className="adm-td">{p.is_active ? '✅' : '⏸️'}</td>
            <td className="adm-td adm-td-actions" onClick={e => e.stopPropagation()}>
              <button className="adm-btn-sm adm-btn-edit" onClick={() => onEdit(p)} title={t('pools.editPool')}>✏️</button>
              <button className="adm-btn-sm adm-btn-delete" onClick={() => onDelete(p)}>🗑</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
