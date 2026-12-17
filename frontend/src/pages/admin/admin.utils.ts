// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Pool, Product } from '../../types';

/** Sortable columns of the pools table. */
export type PoolSortCol = 'name' | 'strategy' | 'target_pct' | 'is_active';

/** Sort value of a pool for a column of the pools table. */
export function poolSortValue(p: Pool, col: PoolSortCol): string | number {
  return col === 'target_pct' ? p.target_pct : col === 'is_active' ? (p.is_active ? 1 : 0) : p[col];
}

/** Target share typed as a percentage, as a 0-1 ratio; null when not a number within 0-100. */
export function parseTargetPct(target: string): number | null {
  const pct = parseFloat(target) / 100;
  return isNaN(pct) || pct < 0 || pct > 1 ? null : pct;
}

/** Up to 10 products not yet in the pool whose ticker or name contains the search text. */
export function availablePoolProducts(products: Product[], poolProducts: { ticker: string }[], search: string): Product[] {
  const assignedTickers = new Set(poolProducts.map(pp => pp.ticker));
  return products.filter(p =>
    !assignedTickers.has(p.ticker) &&
    (search === '' || p.ticker.toLowerCase().includes(search.toLowerCase()) || p.name.toLowerCase().includes(search.toLowerCase()))
  ).slice(0, 10);
}
