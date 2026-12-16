// SPDX-License-Identifier: AGPL-3.0-or-later
// Typed builders for the API-shaped data the frontend tests feed to mocked query hooks.
//
// Each builder returns a complete object of the real API type (so TypeScript flags any drift
// between a test fixture and the API) with neutral, fictitious defaults. Pass the values a test
// asserts on as explicit overrides at the call site: a default is only ever filler.
import type {
  AccountPosition,
  AccountSummary,
  Broker,
  Dashboard,
  Holding,
  PoolDashboard,
  PortfolioCapitalGains,
  Product,
  TickerCapitalGains,
  Transaction,
  User,
} from '../../src/types';

/** A portfolio (the API's `User` type), e.g. `makePortfolio({ id: 2, name: 'Portfolio 2' })`. */
export function makePortfolio(overrides: Partial<User> = {}): User {
  return { id: 1, name: 'Portfolio 1', created_at: null, ...overrides };
}

/** A product. Defaults to a EUR financial asset, not TTF-eligible. */
export function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    ticker: 'TEST.PA',
    name: 'Test product',
    category: 'Actif',
    currency: 'EUR',
    is_ttf_eligible: false,
    ...overrides,
  };
}

/** A priced holding (Positions page, Dashboard), unassigned to any pool by default. */
export function makeHolding(overrides: Partial<Holding> = {}): Holding {
  return {
    ticker: 'TEST.PA',
    product_name: 'Test product',
    category: 'Actif',
    pool_id: null,
    pool_name: null,
    quantity: 1,
    last_price: 100,
    last_price_date: '2024-01-01',
    last_price_source: 'yahoo',
    value_eur: 100,
    currency: 'EUR',
    ...overrides,
  };
}

/** One position inside an account of the accounts summary. */
export function makeAccountPosition(overrides: Partial<AccountPosition> = {}): AccountPosition {
  return {
    ticker: 'TEST.PA',
    product_name: 'Test product',
    category: 'Actif',
    quantity: 1,
    last_price: 100,
    last_price_date: '2024-01-01',
    last_price_source: 'yahoo',
    value_eur: 100,
    currency: 'EUR',
    ...overrides,
  };
}

/** One account of the accounts summary, empty (no cash, no position) by default. */
export function makeAccountSummary(overrides: Partial<AccountSummary> = {}): AccountSummary {
  return {
    id: 1,
    name: 'Test broker',
    currency: 'EUR',
    cash_balance_eur: 0,
    cash_balances: [],
    positions: [],
    positions_value_eur: 0,
    total_eur: 0,
    ...overrides,
  };
}

/** A broker (account) as `useBrokers` returns it: EUR, no commission schedule, no ticker
 *  restriction, no withdrawal fee, no monthly FX allowance, no extra cash currency. */
export function makeBroker(overrides: Partial<Broker> = {}): Broker {
  return {
    id: 1,
    portfolio_ids: [1],
    name: 'Test broker',
    currency: 'EUR',
    commission_schedule: null,
    allowed_tickers: null,
    withdrawal_fee_eur: 0,
    withdrawal_first_free: false,
    commission_profile: null,
    commission_sale_rate: 0,
    include_fees_in_cump: false,
    monthly_free_eur: null,
    above_monthly_rate: 0.01,
    weekend_rate: null,
    color: null,
    is_cto: false,
    default_fee_tickers: null,
    cash_currencies: null,
    ...overrides,
  };
}

/** A transaction row: a one-unit EUR buy of a test product by default. */
export function makeTransaction(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 1,
    portfolio_id: 1,
    account_id: 1,
    date: '2024-01-15',
    type: 'Actif',
    ticker: 'TEST.PA',
    currency: 'EUR',
    exchange_rate: 1,
    quantity: -1,
    unit_price: 100,
    unit_price_eur: 100,
    total_amount: -100,
    total_amount_eur: -100,
    balance_currency: null,
    balance_eur: null,
    linked_transaction_id: null,
    fractional_parent_id: null,
    ...overrides,
  };
}

/** One pool of the dashboard payload, on target by default. */
export function makePoolDashboard(overrides: Partial<PoolDashboard> = {}): PoolDashboard {
  return {
    id: 1,
    name: 'Test pool',
    strategy: 'Offensive',
    target_pct: 0,
    current_value_eur: 0,
    current_pct: 0,
    gap_pct: 0,
    ...overrides,
  };
}

/** The dashboard payload: an empty portfolio by default. */
export function makeDashboard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    total_eur: 0,
    invested_eur: 0,
    offensive_eur: 0,
    defensive_eur: 0,
    pools: [],
    liquidity_eur: 0,
    last_updated: null,
    ...overrides,
  };
}

/** One ticker's capital gains: no position, no gain and no sale by default. */
export function makeTickerCapitalGains(overrides: Partial<TickerCapitalGains> = {}): TickerCapitalGains {
  return {
    ticker: 'TEST.PA',
    product_name: 'Test product',
    cump: 0,
    qty_held: 0,
    cost_basis_eur: 0,
    current_value_eur: 0,
    unrealized_pv: 0,
    realized_pv_total: 0,
    events: [],
    ...overrides,
  };
}

/** A portfolio's capital gains: no ticker and zero totals by default. */
export function makeCapitalGains(overrides: Partial<PortfolioCapitalGains> = {}): PortfolioCapitalGains {
  return {
    portfolio_id: 1,
    tickers: [],
    total_unrealized_pv: 0,
    total_realized_pv: 0,
    total_pv: 0,
    ...overrides,
  };
}
