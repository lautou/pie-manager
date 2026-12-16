// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Pure computations behind the Tax page (moins-values reportables).
 *
 * Business rules (relative to the current calendar year — see currentYear below):
 *  - EXPIRED:  tax_year is more than EXPIRY_LIMIT years old
 *  - EXPIRING: tax_year is exactly EXPIRY_LIMIT years old (last usable year — warn)
 *  - ACTIVE:   tax_year is EXPIRY_LIMIT years old or newer
 *
 * Totals only include ACTIVE rows.
 * amount_eur is stored as negative (loss), e.g. -12450.
 */
import type { FiscalCarryForward } from '../../types';
import type { FiscalPvDetail } from '../../api/queries';

// Read at call time, not at module load: a tab left open over New Year (or a test that
// fakes the clock after import) would otherwise keep the previous year.
export const currentYear = (): number => new Date().getFullYear();
export const EXPIRY_LIMIT = 10; // carry-forward expires after 10 years
/** Oldest year ever offered in the "add a year" selector. */
const OLDEST_SELECTABLE_YEAR = 2010;

export function isExpired(taxYear: number): boolean {
  return currentYear() - taxYear > EXPIRY_LIMIT;
}

export function isExpiring(taxYear: number): boolean {
  return currentYear() - taxYear === EXPIRY_LIMIT;
}

export function isCurrent(taxYear: number): boolean {
  return taxYear === currentYear();
}

/** Years usable for a new row: not already in DB, not future, newest first. */
export function buildAvailableYears(existing: FiscalCarryForward[]): number[] {
  const oldestExisting = existing.length > 0
    ? Math.min(...existing.map((e) => e.tax_year))
    : OLDEST_SELECTABLE_YEAR;
  const usedYears = new Set(existing.map((e) => e.tax_year));
  const years: number[] = [];
  const start = currentYear(); // current year is enterable (capital gains already realised)
  const end = Math.min(oldestExisting, OLDEST_SELECTABLE_YEAR);
  for (let y = start; y >= end; y--) {
    if (!usedYears.has(y)) years.push(y);
  }
  return years;
}

/** Sum of the non-expired carry-forward amounts (a negative number, or 0). */
export function activeCarryForwardTotal(entries: FiscalCarryForward[]): number {
  return entries
    .filter((e) => !isExpired(e.tax_year))
    .reduce((sum, e) => sum + e.amount_eur, 0);
}

export interface DisposalSummary {
  grossGains: number;
  grossLosses: number;
  /** A net-zero disposal counts as a gain/neutral row, not a loss — every row lands in
   * exactly one of the two lists. */
  gains: FiscalPvDetail[];
  losses: FiscalPvDetail[];
}

/** Split the current year's disposals into gains and losses, with their gross totals. */
export function summarizeDisposals(details: FiscalPvDetail[]): DisposalSummary {
  const gains = details.filter((d) => d.realized_pv >= 0);
  const losses = details.filter((d) => d.realized_pv < 0);
  return {
    grossGains: gains.reduce((sum, d) => sum + d.realized_pv, 0),
    grossLosses: losses.reduce((sum, d) => sum + d.realized_pv, 0),
    gains,
    losses,
  };
}
