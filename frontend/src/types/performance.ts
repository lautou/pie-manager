// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CashBalance } from './broker';

export interface DailySnapshot {
  id: number;
  portfolio_id: number;
  date: string;
  total_eur: number;
  offensive_eur: number;
  defensive_eur: number;
}

export interface PoolValue {
  pool_id: number;
  pool_name: string;
  strategy: string;
  value_eur: number;
}

export interface DailyWithPools {
  date: string;
  total_eur: number;
  offensive_eur: number;
  defensive_eur: number;
  pools: PoolValue[];
}

export interface MonthlySnapshot {
  id: number;
  portfolio_id: number;
  date: string;
  total_eur: number;
  offensive_eur: number;
  defensive_eur: number;
  contributions_eur: number;
  performance_pct: number;
  performance_index: number;
}

export interface PoolDashboard {
  id: number;
  name: string;
  strategy: string;
  target_pct: number;
  current_value_eur: number;
  current_pct: number;
  gap_pct: number;
  color?: string | null;
}

export interface Dashboard {
  total_eur: number;
  invested_eur: number;
  offensive_eur: number;
  defensive_eur: number;
  pools: PoolDashboard[];
  liquidity_eur: number;
  cash_by_currency?: CashBalance[];
  last_updated: string | null;
}

/** One pool of a rebalancing simulation (backend `PoolRebalanceOut`). `target_pct` is a 0-1
 * fraction, `current_pct` already a percentage. Each mode has its own amount/fee/net triple. */
export interface RebalancingPoolResult {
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

/** Response of `POST /api/dashboard/rebalancing` (backend `RebalancingOut`,
 * backend/app/api/routers/rebalancing.py, filled by `compute_rebalancing`). */
export interface RebalancingResult {
  total_current: number;
  total_apport: number;
  total_after: number;
  liquidity_available: number;
  external_injection: number;
  /** null: even an unlimited injection can't reach every target without selling. */
  injection_total_needed: number | null;
  injection_blocking_pools: RebalancingBlockingPool[];
  pools: RebalancingPoolResult[];
}
