// SPDX-License-Identifier: AGPL-3.0-or-later

export interface CommissionTier {
  up_to: number | null;
  type: "flat" | "percent";
  value: number;
}

export interface Broker {
  id: number;
  portfolio_ids: number[];
  name: string;
  currency: string;
  commission_schedule: CommissionTier[] | null;
  allowed_tickers: string[] | null;
  withdrawal_fee_eur: number;
  withdrawal_first_free: boolean;
  commission_profile: string | null;
  commission_sale_rate: number;
  include_fees_in_cump: boolean;
  monthly_free_eur: number | null;
  above_monthly_rate: number;
  weekend_rate: number | null;
  color?: string | null;
  is_cto: boolean;
  default_fee_tickers?: string[] | null;
  // Currencies held in cash besides the main one (issue #186)
  cash_currencies?: string[] | null;
}

export interface AccountPosition {
  ticker: string;
  product_name: string;
  category: string | null;
  instrument_type?: string | null;
  quantity: number;
  last_price: number;
  last_price_date: string | null;
  last_price_source: string;
  value_eur: number;
  currency: string;
}

// One cash wallet: balance in its own currency, and its value at today's rate (issue #186)
export interface CashBalance {
  currency: string;
  balance: number;
  balance_eur: number;
}

export interface AccountSummary {
  id: number;
  name: string;
  currency: string;
  // Sum of cash_balances at today's rate
  cash_balance_eur: number;
  cash_balances: CashBalance[];
  positions: AccountPosition[];
  positions_value_eur: number;
  total_eur: number;
}
