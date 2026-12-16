// SPDX-License-Identifier: AGPL-3.0-or-later
// Row tint and legend swatch per transaction currency on the Transactions page. Any ISO code
// gets a color: the usual ones keep their historical tint, any other currency picks a stable one
// from a small palette, so a new currency never needs a code change.

export interface CurrencyColors {
  bg: string;
  border: string;
}

const KNOWN: Record<string, CurrencyColors> = {
  EUR: { bg: '#fff', border: '#d4d4d4' },
  JPY: { bg: '#FFFDE7', border: '#FDD835' },
  GBP: { bg: '#FCE4EC', border: '#E91E63' },
  USD: { bg: '#E3F2FD', border: '#1976D2' },
};

const PALETTE: CurrencyColors[] = [
  { bg: '#E8F5E9', border: '#43A047' },
  { bg: '#F3E5F5', border: '#8E24AA' },
  { bg: '#FFF3E0', border: '#FB8C00' },
  { bg: '#E0F7FA', border: '#00ACC1' },
  { bg: '#EFEBE9', border: '#6D4C41' },
];

export function currencyColors(currency: string): CurrencyColors {
  const known = KNOWN[currency];
  if (known) return known;
  const hash = [...currency].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return PALETTE[hash % PALETTE.length];
}

// Currencies to show in the legend: EUR first, then alphabetical.
export const legendCurrencies = (currencies: string[]): string[] =>
  [...new Set(currencies)].sort((a, b) => Number(a !== 'EUR') - Number(b !== 'EUR') || a.localeCompare(b));
