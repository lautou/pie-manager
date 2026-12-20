// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { nativePositionValue } from './positionValue';

describe('nativePositionValue', () => {
  it('multiplies the held quantity by the native unit price', () => {
    // 10 units at 4 USD = 40 USD, whatever the EUR value (FX) is
    expect(nativePositionValue({ quantity: 10, last_price: 4 }, 'USD')).toBe(40);
  });

  it.each([
    ['a EUR position', { quantity: 10, last_price: 4 }, 'EUR'],
    ['a position without a price', { quantity: 10, last_price: 0 }, 'USD'],
    ['physical gold', { quantity: 1, last_price: 500, instrument_type: 'Or physique' }, 'USD'],
  ])('is null for %s', (_label, pos, currency) => {
    expect(nativePositionValue(pos, currency)).toBeNull();
  });
});
