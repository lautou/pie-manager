// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PoolListItem, Product } from '../../types';

/** Sortable columns of the pools table. */
export type PoolSortCol = 'name' | 'strategy' | 'target_pct' | 'product_count' | 'is_active';

/** Sort value of a pool for a column of the pools table. */
export function poolSortValue(p: PoolListItem, col: PoolSortCol): string | number {
  return col === 'is_active' ? (p.is_active ? 1 : 0) : p[col];
}

/** Target share typed as a percentage, as a 0-1 ratio; null when not a number within 0-100. */
export function parseTargetPct(target: string): number | null {
  const pct = parseFloat(target) / 100;
  return isNaN(pct) || pct < 0 || pct > 1 ? null : pct;
}

/** A 0-1 target ratio as the percentage typed in the pool form, decimals kept (0.125 → "12.5"). */
export function targetPctInput(ratio: number): string {
  // toPrecision drops the float noise of the product (0.07 * 100 = 7.000000000000001).
  return String(Number((ratio * 100).toPrecision(12)));
}

/** Up to 10 products not yet in the pool whose ticker or name contains the search text. */
export function availablePoolProducts(products: Product[], poolProducts: { ticker: string }[], search: string): Product[] {
  const assignedTickers = new Set(poolProducts.map(pp => pp.ticker));
  return products.filter(p =>
    !assignedTickers.has(p.ticker) &&
    (search === '' || p.ticker.toLowerCase().includes(search.toLowerCase()) || p.name.toLowerCase().includes(search.toLowerCase()))
  ).slice(0, 10);
}
