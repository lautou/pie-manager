// SPDX-License-Identifier: AGPL-3.0-or-later

export interface Pool {
  id: number;
  portfolio_id: number;
  name: string;
  strategy: string;
  target_pct: number;
  is_active: boolean;
  color?: string | null;
}

export interface PoolAllocationEntry {
  key: string;
  label: string;
  value_eur: number;
  pct: number;
}

export interface PoolAllocation {
  pool_id: number;
  pool_name: string;
  total_eur: number;
  by_sector: PoolAllocationEntry[];
  by_company: PoolAllocationEntry[];
  unclassified_eur: number;
  unclassified_pct: number;
  holdings_updated_at: string | null;
}
