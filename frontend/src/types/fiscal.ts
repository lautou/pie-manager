// SPDX-License-Identifier: AGPL-3.0-or-later

// ── Capital Gains (Plus-Values) ────────────────────────────────────────────

export interface CapitalGainsEvent {
  date: string;
  ticker: string;
  product_name: string;
  qty_sold: number;
  cump_at_sell: number;
  sell_price_eur: number;
  realized_pv: number;
  account_id: number;
}

export interface TickerCapitalGains {
  ticker: string;
  product_name: string;
  cump: number;
  qty_held: number;
  cost_basis_eur: number;
  current_value_eur: number;
  unrealized_pv: number;
  realized_pv_total: number;
  events: CapitalGainsEvent[];
}

export interface PortfolioCapitalGains {
  portfolio_id: number;
  tickers: TickerCapitalGains[];
  total_unrealized_pv: number;
  total_realized_pv: number;
  total_pv: number;
}

// ── Fiscal Carry-Forward (Moins-Values Reportables) ────────────────────────

export interface FiscalCarryForward {
  id: number;
  portfolio_id: number;
  tax_year: number;
  amount_eur: number;
}
