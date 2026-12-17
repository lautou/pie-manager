// SPDX-License-Identifier: AGPL-3.0-or-later

export interface Holding {
  ticker: string;
  product_name: string;
  category: string | null;
  instrument_type?: string | null;
  pool_id: number | null;
  pool_name: string | null;
  quantity: number;
  last_price: number;
  last_price_date: string | null;
  last_price_source: string;
  value_eur: number;
  currency: string;
}

// ── ETF look-through holdings & pool sector/company allocation ────────────

export interface EtfHolding {
  ticker: string;
  name: string;
  weight_pct: number;
}

export interface SectorWeighting {
  sector: string;
  weight_pct: number;
}

export interface EtfComposition {
  ticker: string;
  name: string;
  top_holdings: EtfHolding[];
  top_holdings_coverage_pct: number;
  sector_weightings: SectorWeighting[];
  bond_duration: number | null;
  bond_maturity: number | null;
  holdings_updated_at: string | null;
}
