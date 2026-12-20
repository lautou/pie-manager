// SPDX-License-Identifier: AGPL-3.0-or-later
// Manually priced products (physical gold): which ones a portfolio holds and how old their price is.
import type { Holding, Product } from '../types';
import { localDateStr } from './format';
import { INSTRUMENT_TYPE_GOLD } from './productConstants';

/** A manual price at most this many days old is fresh. */
export const FRESH_DAYS = 7;

/** A manually priced product is flagged stale once its latest price is older than this. */
export const STALE_DAYS = 30;

/** Returns how many calendar days ago `dateStr` (YYYY-MM-DD) is, relative to today. */
export function daysSince(dateStr: string): number {
  const todayMs = new Date(localDateStr()).getTime();
  const priceMs = new Date(dateStr).getTime();
  return Math.floor((todayMs - priceMs) / (1000 * 60 * 60 * 24));
}

/** True when a price history (newest first) has no price, or its latest is older than STALE_DAYS. */
export function isPriceStale(prices: { date: string }[]): boolean {
  const latestDate = prices.length > 0 ? prices[0].date : null;
  return !latestDate || daysSince(latestDate) > STALE_DAYS;
}

/**
 * The manually priced products this portfolio actually holds (issue #75): the global product
 * catalog has one OR.PHYSIQUE row shared by every portfolio, so filtering on the instrument type
 * alone showed it for every portfolio, whether or not it ever held physical gold.
 */
export function heldManualProducts(products: Product[] | undefined, holdings: Holding[] | undefined): Product[] {
  const heldTickers = new Set((holdings ?? []).map((h) => h.ticker));
  return (products ?? []).filter(
    (p) => p.instrument_type === INSTRUMENT_TYPE_GOLD && heldTickers.has(p.ticker),
  );
}
