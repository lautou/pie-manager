// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatPct1, localDateStr } from '../../utils/format';
import type { Dashboard, Holding, PoolDashboard } from '../../types';
import { DEFAULT_SERIES_COLOR, POOL_COLORS } from '../../theme/chartPalette';
import { ui } from '../../theme/uiColors';

/** A manually priced product is flagged stale once its latest price is older than this. */
export const STALE_DAYS = 30;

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
  children?: TreemapNode[];
  [key: string]: unknown;
}

/** Returns how many calendar days ago `dateStr` (YYYY-MM-DD) is, relative to today. */
export function daysSince(dateStr: string): number {
  const todayStr = localDateStr();
  const todayMs = new Date(todayStr).getTime();
  const priceMs = new Date(dateStr).getTime();
  return Math.floor((todayMs - priceMs) / (1000 * 60 * 60 * 24));
}

/** True when a price history (newest first) has no price, or its latest is older than STALE_DAYS. */
export function isPriceStale(prices: { date: string }[]): boolean {
  const latestDate = prices.length > 0 ? prices[0].date : null;
  return !latestDate || daysSince(latestDate) > STALE_DAYS;
}

/** Resolve pool color: DB color takes priority over hardcoded fallback. */
export const getPoolColor = (name: string, pools?: { name: string; color?: string | null }[]) => {
  const pool = pools?.find(p => p.name === name);
  return pool?.color ?? POOL_COLORS[name] ?? DEFAULT_SERIES_COLOR;
};

/** The Legacy pool is hidden once it is empty; every other pool is always shown. */
export function isActivePool(pool: PoolDashboard): boolean {
  return pool.name !== 'Legacy' || pool.current_value_eur > 0;
}

export function buildDonutData(activePools: PoolDashboard[]): { x: string; y: number }[] {
  return activePools.map((p) => ({
    x: `${p.name} (${formatPct1(p.current_pct)})`,
    y: p.current_value_eur,
  }));
}

/** Extracts the pool name from a donut label built by `buildDonutData`. */
export function poolNameFromDonutLabel(label?: string): string | undefined {
  return label?.split(' (')[0];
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
          : [{ name: pool.name, value: pool.current_value_eur, pool: pool.name, poolColor: pc, pct: pool.current_pct }],
      };
    });
}

/**
 * Offensive/Defensive share, relative to invested assets only — uninvested cash
 * (liquidity_eur) sits outside both strategy sleeves, see CLAUDE.md.
 */
export function strategySharePct(dashboard: Dashboard, strategyEur: number): string {
  return formatPct1(dashboard.invested_eur > 0 ? strategyEur / dashboard.invested_eur * 100 : 0);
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

/** Color of a gain/loss amount: green when positive, red when negative, default when zero. */
export function signColor(value: number): string | undefined {
  if (value > 0) return ui.text.success;
  if (value < 0) return ui.text.danger;
  return undefined;
}

/** '+' before a positive figure (a negative one already carries its '-'). */
export function signPrefix(value: number): string {
  return value > 0 ? '+' : '';
}

/** Unrealized gain as a % of cost basis, or null when the cost basis is zero. */
export function unrealizedPvPct(unrealizedPv: number, costBasisEur: number): number | null {
  return costBasisEur !== 0 ? (unrealizedPv / costBasisEur) * 100 : null;
}
