// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Types and pure computations of the rebalancing simulator (RebalancingPage).
 *
 * The response types mirror the backend's `RebalancingOut`/`PoolRebalanceOut`/`PoolBlockingOut`
 * (backend/app/api/routers/rebalancing.py), filled by `compute_rebalancing` in
 * rebalancing_service.py. The backend always sends every field; the `??` fallbacks below are the
 * page's long-standing tolerance of a partial response, kept as they were.
 */

export type RebalMode = 'contribution' | 'hybrid' | 'hard';

export type SeverityLevel = 'ok' | 'warning' | 'danger';

/** One pool of the simulation (backend `PoolRebalanceOut`). `target_pct` is a 0-1 fraction,
 * `current_pct` already a percentage. Each mode has its own amount/fee/net triple. */
export interface RebalancingSimulationPool {
  id: number;
  name: string;
  strategy: string;
  target_pct: number;
  current_value: number;
  current_pct: number;
  target_value_after: number;
  injection_amount: number;
  rebalance_amount: number;
  hybrid_amount: number;
  injection_fee: number;
  rebalance_fee: number;
  hybrid_fee: number;
  injection_net: number;
  rebalance_net: number;
  hybrid_net: number;
}

/** A pool with no target that still holds value (backend `PoolBlockingOut`). */
export interface RebalancingBlockingPool {
  id: number;
  name: string;
  current_value: number;
}

/** Response of `POST /api/dashboard/rebalancing` (backend `RebalancingOut`). */
export interface RebalancingSimulation {
  total_current: number;
  total_apport: number;
  total_after: number;
  liquidity_available: number;
  external_injection: number;
  /** null: even an unlimited injection can't reach every target without selling. */
  injection_total_needed: number | null;
  injection_blocking_pools: RebalancingBlockingPool[];
  pools: RebalancingSimulationPool[];
}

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
  /** Pools with a target (target_pct > 0): the only ones shown as cards. */
  pools: RebalancingSimulationPool[];
  /** Total capital distributed: liquidity plus the typed injection. */
  budget: number;
  totalCurrent: number;
  totalNeeded: number | null;
  isFullyRebalanced: boolean;
  blockingPools: RebalancingBlockingPool[];
  blockingAmount: number;
  blockingNames: string;
}

export function summarizeSimulation(sim: RebalancingSimulation): SimulationSummary {
  const pools = (sim.pools ?? []).filter((p) => p.target_pct > 0);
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

/** Euros still missing, after the hybrid trades, to bring every pool up to its target. */
export function hybridResidualGap(pools: RebalancingSimulationPool[], totalAfter: number): number {
  return pools.reduce((sum, p) => {
    const afterValue = p.current_value + p.hybrid_amount;
    const targetValue = totalAfter * p.target_pct;
    return sum + Math.max(0, targetValue - afterValue);
  }, 0.0);
}

export function isHybridSufficient(residualGap: number): boolean {
  return residualGap < 0.50;
}

/** The selected mode's trade amount, fee and net for one pool. */
export function modeTrade(p: RebalancingSimulationPool, mode: RebalMode): { amount: number; fee: number; net: number } {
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
  p: RebalancingSimulationPool,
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
  const scale = targetPct * 1.5;
  return Math.min(100, pct / scale * 100);
}
