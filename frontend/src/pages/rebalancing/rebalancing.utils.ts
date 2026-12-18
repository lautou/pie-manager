// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Types and pure computations of the rebalancing simulator (RebalancingPage).
 *
 * The response types (`RebalancingResult`, `RebalancingPoolResult`) live in types/performance.ts.
 * The backend always sends every field; the `??` fallbacks below are the
 * page's long-standing tolerance of a partial response, kept as they were.
 */

import type { RebalancingBlockingPool, RebalancingPoolResult, RebalancingResult } from '../../types';

export type RebalMode = 'contribution' | 'hybrid' | 'hard';

export type SeverityLevel = 'ok' | 'warning' | 'danger';

/** Severity of a gap (in percentage points) on the configured absolute-value scale. */
export function severityLevel(gapPct: number, okPct: number, warningPct: number): SeverityLevel {
  const abs = Math.abs(gapPct);
  if (abs < okPct) return 'ok';
  if (abs < warningPct) return 'warning';
  return 'danger';
}

/** i18n key (under `rebalancing.`) of the severity-only label of a pool with no action. */
export function severityLabelKey(level: SeverityLevel): 'onTargetLabel' | 'warningLabel' | 'dangerLabel' {
  return level === 'ok' ? 'onTargetLabel'
    : level === 'warning' ? 'warningLabel' : 'dangerLabel';
}

/** What the banners need from a simulation, independent of the selected mode. */
export interface SimulationSummary {
  /** The pools shown as cards: those with a target, and those without one that still hold money
   *  (a "Legacy" pool), since Hybride and Rééquilibrage complet sell them. */
  pools: RebalancingPoolResult[];
  /** Total capital distributed: liquidity plus the typed injection. */
  budget: number;
  totalCurrent: number;
  totalNeeded: number | null;
  isFullyRebalanced: boolean;
  blockingPools: RebalancingBlockingPool[];
  blockingAmount: number;
  blockingNames: string;
}

/** Above this value (EUR) a pool without a target still holds money, as in the backend's
 *  find_untargeted_pools_with_value. */
const HELD_VALUE_EUR = 0.01;

/** A gap in percentage points as displayed: one decimal, signed, and "0.0" (never "+0.0" or
 *  "-0.0") when it rounds to zero. */
export function formatGapPct(gap: number): string {
  const rounded = gap.toFixed(1);
  if (Number(rounded) === 0) return '0.0';
  return gap > 0 ? `+${rounded}` : rounded;
}

export function summarizeSimulation(sim: RebalancingResult): SimulationSummary {
  const pools = (sim.pools ?? []).filter((p) => p.target_pct > 0 || p.current_value > HELD_VALUE_EUR);
  const budget = (sim.total_apport ?? 0);
  // injection_total_needed is computed server-side (single source of truth, shared with the
  // actual "injection seule" allocation algorithm) — see compute_injection_total_needed in
  // rebalancing_service.py.
  const totalNeeded: number | null = sim.injection_total_needed ?? null;
  // Pools with target_pct≈0 that still hold real value (e.g. a "Legacy" pool) — see
  // find_untargeted_pools_with_value in rebalancing_service.py. Their presence is *why*
  // injection_total_needed can be null; the banner names them.
  const blockingPools = sim.injection_blocking_pools ?? [];
  return {
    pools,
    budget,
    totalCurrent: sim.total_current ?? 0,
    totalNeeded,
    isFullyRebalanced: totalNeeded !== null && budget >= totalNeeded - 0.5,
    blockingPools,
    blockingAmount: blockingPools.reduce((s, p) => s + p.current_value, 0),
    blockingNames: blockingPools.map((p) => p.name).join(', '),
  };
}

/**
 * Euros still missing, after the hybrid trades, to bring up the pools still short of their target
 * by at least the "on target" tolerance (`okPct`, in points of `totalAfter`). A smaller shortfall
 * is on target, as the pool card says, and the backend never trades it (#285).
 */
export function hybridResidualGap(pools: RebalancingPoolResult[], totalAfter: number, okPct: number): number {
  const tolerance = totalAfter * okPct / 100;
  return pools.reduce((sum, p) => {
    const shortfall = totalAfter * p.target_pct - (p.current_value + p.hybrid_amount);
    return shortfall >= tolerance ? sum + shortfall : sum;
  }, 0.0);
}

export function isHybridSufficient(residualGap: number): boolean {
  return residualGap < 0.50;
}

/** The selected mode's trade amount, fee and net for one pool. */
export function modeTrade(p: RebalancingPoolResult, mode: RebalMode): { amount: number; fee: number; net: number } {
  if (mode === 'contribution') {
    return { amount: p.injection_amount, fee: p.injection_fee ?? 0, net: p.injection_net ?? 0 };
  }
  if (mode === 'hybrid') {
    return { amount: p.hybrid_amount, fee: p.hybrid_fee ?? 0, net: p.hybrid_net ?? 0 };
  }
  return { amount: p.rebalance_amount, fee: p.rebalance_fee ?? 0, net: p.rebalance_net ?? 0 };
}

/**
 * Denominator of the "après" %. "hard" (Rééquilibrage complet) never injects liquidity —
 * rebalance_amount is computed against total_current, so the resulting % must be too.
 * total_after (which includes uninvested cash) only applies when the mode's amount actually
 * grows the total (contribution/hybrid).
 */
export function afterTotalFor(mode: RebalMode, totalCurrent: number, totalAfter: number): number {
  return mode === 'hard' ? totalCurrent : totalAfter;
}

/** Everything a pool card displays, for the selected mode. */
export interface PoolSimulationView {
  amount: number;
  fee: number;
  net: number;
  afterValue: number;
  afterPct: number;
  targetPct: number;
  currentPct: number;
  isSell: boolean;
  gapBefore: number;
  gapAfter: number;
  levelBefore: SeverityLevel;
  levelAfter: SeverityLevel;
}

export function poolSimulationView(
  p: RebalancingPoolResult,
  mode: RebalMode,
  afterTotal: number,
  okPct: number,
  warningPct: number,
): PoolSimulationView {
  const { amount, fee, net } = modeTrade(p, mode);
  const afterValue = p.current_value + amount;
  // A zero denominator (empty portfolio) falls back to 0%, never NaN/Infinity.
  const afterPct = afterTotal > 0 ? afterValue / afterTotal * 100 : 0;
  const targetPct = p.target_pct * 100;
  const currentPct = p.current_pct;
  const gapBefore = currentPct - targetPct;
  const gapAfter = afterPct - targetPct;
  return {
    amount, fee, net, afterValue, afterPct, targetPct, currentPct,
    isSell: amount < -0.01,
    gapBefore,
    gapAfter,
    levelBefore: severityLevel(gapBefore, okPct, warningPct),
    levelAfter: severityLevel(gapAfter, okPct, warningPct),
  };
}

/** Position (0-100%) of a percentage on a bar whose full width is 1.5× the target. */
export function barPosition(pct: number, targetPct: number): number {
  // A pool without a target (Legacy) has no scale: any holding fills the bar, none leaves it empty.
  if (targetPct <= 0) return pct > 0 ? 100 : 0;
  const scale = targetPct * 1.5;
  return Math.min(100, pct / scale * 100);
}
