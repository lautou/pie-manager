// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PortfolioCapitalGains, TickerCapitalGains, CapitalGainsEvent } from '../../types';
import { compareText } from '../../utils/compare';
import { gainPct } from '../../utils/pv';

// ── Summary table ─────────────────────────────────────────────────────────────

export type SummarySortCol = 'ticker' | 'cump' | 'current_value_eur' | 'cost_basis_eur' | 'unrealized_pv' | 'unrealized_pv_pct' | 'realized_pv_total' | 'net_pv';

// Column labels come from i18n (summaryColLabels); this only maps a column to its sort key.
export const SUMMARY_COLS: { key: SummarySortCol; index: number }[] = [
  { key: 'ticker',            index: 0 },
  { key: 'ticker',            index: 1 },  // name column, sorts like the ticker
  { key: 'cump',              index: 2 },
  { key: 'current_value_eur', index: 3 },
  { key: 'cost_basis_eur',    index: 4 },
  { key: 'unrealized_pv',     index: 5 },
  { key: 'unrealized_pv_pct', index: 6 },
  { key: 'realized_pv_total', index: 7 },
  { key: 'net_pv',            index: 8 },
];

// Sort key for column index (the table only passes the indexes of SUMMARY_COLS)
export function summaryColKey(index: number): SummarySortCol {
  return SUMMARY_COLS[index].key;
}

/** Unrealized gain as a % of the cost basis, 0 when there is no cost basis. */
function unrealizedPct(t: TickerCapitalGains): number {
  return gainPct(t.unrealized_pv, t.cost_basis_eur) ?? 0;
}

export function compareTickers(a: TickerCapitalGains, b: TickerCapitalGains, col: SummarySortCol): number {
  switch (col) {
    case 'ticker':            return compareText(a.ticker, b.ticker);
    case 'cump':              return a.cump - b.cump;
    case 'current_value_eur': return a.current_value_eur - b.current_value_eur;
    case 'cost_basis_eur':    return a.cost_basis_eur - b.cost_basis_eur;
    case 'unrealized_pv':     return a.unrealized_pv - b.unrealized_pv;
    case 'unrealized_pv_pct': return unrealizedPct(a) - unrealizedPct(b);
    case 'realized_pv_total': return a.realized_pv_total - b.realized_pv_total;
    case 'net_pv':            return (a.unrealized_pv + a.realized_pv_total) - (b.unrealized_pv + b.realized_pv_total);
  }
}

// ── Disposal history ──────────────────────────────────────────────────────────

export type EventSortCol = 'date' | 'ticker' | 'qty_sold' | 'cump_at_sell' | 'sell_price_eur' | 'realized_pv';

// Column labels come from i18n (eventColLabels); this only maps a column to its sort key.
export const EVENT_COLS: { key: EventSortCol }[] = [
  { key: 'date' },
  { key: 'ticker' },
  { key: 'ticker' },
  { key: 'qty_sold' },
  { key: 'cump_at_sell' },
  { key: 'sell_price_eur' },
  { key: 'realized_pv' },
];

export function compareEvents(a: CapitalGainsEvent, b: CapitalGainsEvent, col: EventSortCol): number {
  switch (col) {
    case 'date':           return a.date.localeCompare(b.date);
    case 'ticker':         return compareText(a.ticker, b.ticker);
    case 'qty_sold':       return a.qty_sold - b.qty_sold;
    case 'cump_at_sell':   return a.cump_at_sell - b.cump_at_sell;
    case 'sell_price_eur': return a.sell_price_eur - b.sell_price_eur;
    case 'realized_pv':    return a.realized_pv - b.realized_pv;
  }
}

// ── Page figures ──────────────────────────────────────────────────────────────

/**
 * What the page shows from the capital gains report: tickers with an open position or realized
 * events, every sell event, the earliest event date and the visible tickers' total cost basis.
 */
export function summarizeCapitalGains(data: PortfolioCapitalGains) {
  // Filter: show tickers with open position or with realized events
  const visibleTickers = data.tickers.filter(
    (t) => t.qty_held > 0 || t.realized_pv_total !== 0,
  );

  // Flatten all sell events, sorted by date DESC by default
  const allEvents: CapitalGainsEvent[] = data.tickers.flatMap((t) => t.events);

  // Earliest realized event date — shown as "depuis" on the KPI card
  const earliestEventDate = allEvents.length > 0
    ? allEvents.map((e) => e.date).sort()[0]
    : null;

  // Total cost basis for percentage on unrealized card
  const totalCost = visibleTickers.reduce((sum, t) => sum + t.cost_basis_eur, 0);

  return { visibleTickers, allEvents, earliestEventDate, totalCost };
}
