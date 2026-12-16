// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { currencyColors, legendCurrencies } from './currencyColors';

describe('currencyColors', () => {
  it('keeps the historical tint of the usual currencies', () => {
    expect(currencyColors('EUR')).toEqual({ bg: '#fff', border: '#d4d4d4' });
    expect(currencyColors('USD').bg).toBe('#E3F2FD');
  });

  it('gives any other currency a stable palette color', () => {
    const chf = currencyColors('CHF');
    expect(chf).toEqual(currencyColors('CHF'));
    expect(['#fff', '#FFFDE7', '#FCE4EC', '#E3F2FD']).not.toContain(chf.bg);
  });
});

describe('legendCurrencies', () => {
  it('lists each currency once, EUR first, then alphabetical', () => {
    expect(legendCurrencies(['USD', 'CHF', 'EUR', 'USD', 'JPY'])).toEqual(['EUR', 'CHF', 'JPY', 'USD']);
  });

  it('works without EUR', () => {
    expect(legendCurrencies(['USD', 'CHF'])).toEqual(['CHF', 'USD']);
  });
});
