// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Centralized formatting utilities, in the locale of the selected UI language (fr-FR for
 * French, en-GB for English, es-ES for Spanish, see i18n/language.ts) regardless of
 * browser/OS settings.
 */
import { appLocale } from '../i18n';

// Intl formatters are costly to build: keep one per locale and option set.
const formatters = new Map<string, Intl.NumberFormat>();
const numberFormat = (options: Intl.NumberFormatOptions): Intl.NumberFormat => {
  const locale = appLocale();
  const key = `${locale}|${JSON.stringify(options)}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, options);
    formatters.set(key, fmt);
  }
  return fmt;
};

const EUR = { style: 'currency', currency: 'EUR' } as const;

/** French and Spanish put a space before %, English doesn't: "27,6 %" / "27.6%". */
const percentSuffix = (): string => (/^(fr|es)/.test(appLocale()) ? ' %' : '%');

const ONE_DECIMAL = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;

/** A percentage's bare number with 1 decimal, for a translation that places the % itself: 27,6 */
export const formatPctNumber1 = (val: number): string => numberFormat(ONE_DECIMAL).format(val);

/** A plain number in the UI locale ("1 234,5" / "1,234.5"), e.g. a quantity. */
export const formatNumber = (val: number, options: Intl.NumberFormatOptions = {}): string =>
  numberFormat(options).format(val);

/** A date in the UI locale, e.g. formatLocaleDate(d, { day: '2-digit', month: 'long', year: 'numeric' }). */
export const formatLocaleDate = (d: Date, options?: Intl.DateTimeFormatOptions): string =>
  d.toLocaleDateString(appLocale(), options);

/** A time of day in the UI locale. */
export const formatLocaleTime = (d: Date, options?: Intl.DateTimeFormatOptions): string =>
  d.toLocaleTimeString(appLocale(), options);

/** Format as EUR currency: 37 353,27 € */
export const formatEUR = (val: number): string => numberFormat(EUR).format(val);

/** A whole EUR amount, no cents: 1 000 € */
export const formatWholeEUR = (val: number): string =>
  numberFormat({ ...EUR, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(val);

/**
 * Format unit prices: 3 decimal places normally, up to 6 for very small values (e.g. JPY rates).
 * 52.317 → "52,317 €"  |  0.00577 → "0,005770 €"
 */
export const formatEUR3 = (val: number): string => {
  if (val !== 0 && Math.abs(val) < 0.01) {
    return numberFormat({ ...EUR, minimumFractionDigits: 6, maximumFractionDigits: 6 }).format(val);
  }
  return numberFormat({ ...EUR, minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(val);
};

/**
 * A percentage with `digits` decimals: "27,6 %". With `withSign`, a "+" before a positive value;
 * a value that rounds to zero never carries a sign ("0,0 %", never "+0,0 %" or "-0,0 %").
 */
export const formatPct = (val: number, digits = 1, withSign = false): string => {
  // A value that rounds to zero is formatted as 0: Intl would otherwise print "-0,0".
  const shown = Math.abs(val) < 0.5 * 10 ** -digits ? 0 : val;
  return numberFormat({
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: withSign ? 'exceptZero' : 'auto',
  }).format(shown) + percentSuffix();
};

/** Format as percentage with 1 decimal: +27,6 % */
export const formatPct1 = (val: number, withSign = false): string => formatPct(val, 1, withSign);

/** Format as percentage with 2 decimals: +8,44 % */
export const formatPct2 = (val: number, withSign = false): string => formatPct(val, 2, withSign);

/** A rate stored as a fraction (0.0025), shown as a percentage with 2 decimals: "0,25 %". */
export const formatRatePct = (fraction: number, digits = 2): string => formatPct(fraction * 100, digits);

/** A gain or loss in EUR with its sign: "+1 234,50 €", "-12,00 €", "0,00 €". */
export const formatSignedEUR = (val: number): string =>
  numberFormat({ ...EUR, signDisplay: 'exceptZero' }).format(val);

/** A short EUR amount for chart axes and presets: "500 €", "10 k €" / "€10k". */
export const formatCompactEUR = (val: number): string =>
  numberFormat({ ...EUR, notation: 'compact', maximumFractionDigits: 0 }).format(val);

/** Format quantity with sign: +2 418 or −4 512 806,375 */
export const formatQty = (val: number, maxDecimals = 6): string => {
  const fmt = numberFormat({ maximumFractionDigits: maxDecimals });
  const abs = fmt.format(Math.abs(val));
  return val >= 0 ? `+${abs}` : `−${abs}`;  // use proper minus sign −
};

/** Format a number in native currency (e.g. 254 310,75 JPY).
 *  maxDecimals = upper bound; minDecimals defaults to maxDecimals (pass 0 for significant-only). */
export const formatNativeCurrency = (val: number, currency: string, maxDecimals = 3, minDecimals?: number): string => {
  const fmt = numberFormat({
    minimumFractionDigits: minDecimals ?? maxDecimals,
    maximumFractionDigits: maxDecimals,
  });
  return `${fmt.format(val)} ${currency}`;
};

/** Cash wallets in their own currencies ("500,00 USD · 784,00 EUR"), or '' when all cash is
 *  in EUR: the EUR total shown next to it already says everything (issue #186). */
export const formatCashBreakdown = (balances: { currency: string; balance: number }[] | undefined): string =>
  balances && balances.some((b) => b.currency !== 'EUR')
    ? balances.map((b) => formatNativeCurrency(b.balance, b.currency, 2)).join(' · ')
    : '';

/** Format a price (unit price, varies in decimals) */
export const formatPrice = (val: number, currency = 'EUR', maxDecimals = 4): string => {
  if (currency === 'EUR') return formatEUR(val);
  const fmt = numberFormat({
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDecimals,
  });
  return `${fmt.format(val)} ${currency}`;
};

/**
 * Format a unit price dropping trailing zeros: up to 4 decimal places.
 * 181.9600 → "181,96 €"  |  4.5608 → "4,5608 €"  |  469.2 → "469,2 €"
 * For non-EUR: appends the currency code instead of symbol.
 */
export const formatUnitPrice = (val: number, currency = 'EUR'): string => {
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 4 };
  // The euro sign goes where the UI locale puts it ("181,96 €" / "€181.96"), like formatEUR.
  if (currency === 'EUR') return numberFormat({ ...EUR, ...digits }).format(val);
  return `${numberFormat(digits).format(val)} ${currency}`;
};

/**
 * Returns today's date as YYYY-MM-DD in LOCAL timezone.
 * Never use new Date().toISOString().slice(0,10) — it returns UTC date
 * which can be the previous day at night in UTC+1/+2.
 */
export const localDateStr = (offset = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return dateToLocalStr(d);
};

/** Convert any Date object to YYYY-MM-DD in LOCAL timezone (not UTC). */
export const dateToLocalStr = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Format YYYY-MM-DD date as DD/MM/YYYY for display */
export const formatDate = (iso: string): string => {
  if (!iso || iso.length < 10) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};
