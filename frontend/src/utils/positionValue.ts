// SPDX-License-Identifier: AGPL-3.0-or-later
import { INSTRUMENT_TYPE_GOLD } from './productConstants';

interface PricedPosition {
  quantity: number;
  last_price: number;
  instrument_type?: string | null;
}

/**
 * A position's value in its own (non-EUR) currency: held quantity × native last price.
 * Null for a EUR position, a position without a price, or physical gold (whose stored price
 * is already the position's total value, not a unit price).
 */
export function nativePositionValue(pos: PricedPosition, currency: string): number | null {
  if (currency === 'EUR' || pos.last_price <= 0 || pos.instrument_type === INSTRUMENT_TYPE_GOLD) return null;
  return pos.quantity * pos.last_price;
}
