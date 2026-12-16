// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { cashTicker, isCashTicker, brokerWallets } from './transactionConstants';

describe('cash wallet helpers (issue #186)', () => {
  it('maps a currency to its cash product', () => {
    expect(cashTicker('EUR')).toBe('LIQUIDITE.EURO');
    expect(cashTicker('USD')).toBe('LIQUIDITE.USD');
  });
  it('recognizes cash products only', () => {
    expect(isCashTicker('LIQUIDITE.USD')).toBe(true);
    expect(isCashTicker('JPYEUR=X')).toBe(false);
  });
  it('lists the main currency first, without duplicates', () => {
    expect(brokerWallets({ currency: 'USD', cash_currencies: ['EUR', 'USD'] })).toEqual(['USD', 'EUR']);
    expect(brokerWallets({ currency: 'EUR' })).toEqual(['EUR']);
  });
});
