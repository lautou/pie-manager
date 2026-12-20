// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatPct1 } from '../../utils/format';
import type { Holding, PoolDashboard } from '../../types';
import { getPoolColor } from '../../utils/poolColors';
import { ui } from '../../theme/uiColors';

/** A gap within this many points of the target is shown in the neutral color. */
const GAP_NEUTRAL_THRESHOLD = 2;

/**
 * recharts v3's Treemap only passes extra fields through to the `content` render prop when
 * the node type carries an index signature (see CLAUDE.md) — keep `[key: string]: unknown`.
 */
export interface TreemapNode {
  name: string;
  value?: number;
  pool?: string;
  poolColor?: string;
  pct?: number;
  /** A stand-in cell for a pool none of whose positions is known: not a ticker, not clickable. */
  placeholder?: boolean;
  children?: TreemapNode[];
  [key: string]: unknown;
}

/** The Legacy pool is hidden once it is empty; every other pool is always shown. */
export function isActivePool(pool: PoolDashboard): boolean {
  return pool.name !== 'Legacy' || pool.current_value_eur > 0;
}

/** One donut slice: its label, its value, and the pool it stands for (selected on click). */
export interface DonutDatum {
  x: string;
  y: number;
  pool: string;
}

export function buildDonutData(activePools: PoolDashboard[]): DonutDatum[] {
  return activePools.map((p) => ({
    x: `${p.name} (${formatPct1(p.current_pct)})`,
    y: p.current_value_eur,
    pool: p.name,
  }));
}

/**
 * Treemap data: pools as parents, their positive positions as children. A position's `pct` is
 * its share of invested assets (`invested_eur`), never of the total portfolio (see CLAUDE.md).
 */
export function buildTreemapData(
  activePools: PoolDashboard[],
  holdings: Holding[],
  investedEur: number,
): TreemapNode[] {
  return activePools
    .filter((p) => p.current_value_eur > 0)
    .map((pool) => {
      const poolPositions = holdings
        .filter((pos) => pos.pool_name === pool.name && pos.value_eur > 0);
      const pc = getPoolColor(pool.name, activePools);
      return {
        name: pool.name,
        pool: pool.name,
        poolColor: pc,
        children: poolPositions.length > 0
          ? poolPositions.map((pos) => ({
              name: pos.ticker,
              value: pos.value_eur,
              pool: pool.name,
              poolColor: pc,
              pct: (pos.value_eur / investedEur) * 100,
            }))
          : [{ name: pool.name, value: pool.current_value_eur, pool: pool.name, poolColor: pc, pct: pool.current_pct, placeholder: true }],
      };
    });
}

/** A pool's positive positions, largest first. */
export function poolPositionsSorted(holdings: Holding[], poolName: string): Holding[] {
  return holdings
    .filter(p => p.pool_name === poolName && p.value_eur > 0)
    .sort((a, b) => b.value_eur - a.value_eur);
}

/** Color of a pool's gap to its target: neutral when close, green above, red below. */
export function gapColor(gapPct: number): string {
  if (Math.abs(gapPct) <= GAP_NEUTRAL_THRESHOLD) return 'inherit';
  return gapPct > 0 ? ui.text.success : ui.text.danger;
}

