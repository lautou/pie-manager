// SPDX-License-Identifier: AGPL-3.0-or-later
import { ui } from '../theme/uiColors';

/** Color for a profit/value figure: green if positive, red if negative, neutral otherwise. */
export function pvColor(val: number): string {
  if (val > 0) return ui.text.success;
  if (val < 0) return ui.text.danger;
  return ui.text.subtle;
}
