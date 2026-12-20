// SPDX-License-Identifier: AGPL-3.0-or-later
import { ui } from '../theme/uiColors';

/** Color for a profit/value figure: green if positive, red if negative, neutral otherwise. */
export function pvColor(val: number): string {
  if (val > 0) return ui.text.success;
  if (val < 0) return ui.text.danger;
  return ui.text.subtle;
}

/** A gain as a percentage of its cost basis, or null when there is no cost basis. */
export function gainPct(gain: number, costBasis: number): number | null {
  return costBasis !== 0 ? (gain / costBasis) * 100 : null;
}
