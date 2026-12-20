// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import type { Pool, PoolListItem } from '../../types';
import { useColumnSort, byValue } from '../../hooks/useColumnSort';
import { DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';
import { formatPct1 } from '../../utils/format';
import { poolSortValue, type PoolSortCol } from './admin.utils';

/**
 * Sortable pools table with each pool's product count (an empty pool is flagged). Only a row's ✏️
 * button opens the pool's edit popup (products included): a click elsewhere on the row does
 * nothing, so selecting or reading a row never opens it by accident.
 */
export default function PoolsTable({ pools, onEdit, onDelete }: {
  pools: PoolListItem[];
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
          <tr key={p.id} className="adm-pool-row">
            <td className="adm-td adm-td-name">
              <span className="adm-dot adm-dot-pool" style={{ backgroundColor: p.color ?? DEFAULT_SERIES_COLOR }} />
              {p.name}
            </td>
            <td className="adm-td">
              <span className={p.strategy === 'Offensive' ? 'adm-strategy adm-strategy-offensive' : 'adm-strategy adm-strategy-defensive'}>{p.strategy}</span>
            </td>
            <td className="adm-td">{formatPct1(p.target_pct * 100)}</td>
            <td className="adm-td">
              {p.product_count === 0
                ? <span className="adm-pool-empty" title={t('pools.noProducts')}>⚠️ 0</span>
                : p.product_count}
            </td>
            <td className="adm-td">{p.is_active ? '✅' : '⏸️'}</td>
            <td className="adm-td adm-td-actions">
              <button className="adm-btn-sm adm-btn-edit" onClick={() => onEdit(p)} title={t('pools.editHint')}>✏️</button>
              <button className="adm-btn-sm adm-btn-delete" onClick={() => onDelete(p)}>🗑</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
