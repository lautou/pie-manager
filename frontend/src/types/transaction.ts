// SPDX-License-Identifier: AGPL-3.0-or-later

export interface ExecutionItemType {
  date: string;
  quantity: number;
  unit_price: number;
  exchange_rate: number;
}

export interface Transaction {
  id: number;
  portfolio_id: number;
  account_id: number;
  date: string;
  type: string;
  ticker: string;
  currency: string;
  exchange_rate: number;
  quantity: number;
  unit_price: number;
  unit_price_eur: number;
  total_amount: number;
  total_amount_eur: number;
  balance_currency: number | null;
  balance_eur: number | null;
  // Cash wallet this row moved (null: forex position or share grant), issue #186
  cash_currency?: string | null;
  linked_transaction_id: number | null;
  fractional_parent_id: number | null;
  operation?: string | null;
}
