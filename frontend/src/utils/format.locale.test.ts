// SPDX-License-Identifier: AGPL-3.0-or-later
/** Figures follow the UI language: fr-FR in French (the default), en-GB in English. */
import { describe, it, expect, afterEach } from 'vitest';
import i18n from '../i18n';
import {
  formatCompactEUR, formatEUR, formatEUR3, formatLocaleDate, formatLocaleTime, formatNumber, formatPct1, formatPct2, formatSignedEUR,
} from './format';

afterEach(async () => { await i18n.changeLanguage('fr'); });

// Intl separates French thousands with a narrow no-break space: compare on plain spaces.
const plain = (s: string) => s.replace(/[  ]/g, ' ');

const DATE = new Date(2026, 11, 16, 14, 5);

describe('format follows the UI language', () => {
  it('formats in French by default', () => {
    expect(plain(formatEUR(1234.5))).toBe('1 234,50 €');
    expect(plain(formatNumber(1234.5678, { maximumFractionDigits: 2 }))).toBe('1 234,57');
    expect(plain(formatPct1(27.6, true))).toBe('+27,6 %');
    expect(formatLocaleDate(DATE, { day: '2-digit', month: 'long', year: 'numeric' })).toBe('16 décembre 2026');
    expect(formatLocaleTime(DATE, { hour: '2-digit', minute: '2-digit' })).toBe('14:05');
  });

  it('switches to English separators, symbol position, % and month names', async () => {
    await i18n.changeLanguage('en');
    expect(formatEUR(1234.5)).toBe('€1,234.50');
    expect(formatEUR3(0.005842)).toBe('€0.005842');
    expect(formatNumber(1234.5678, { maximumFractionDigits: 2 })).toBe('1,234.57');
    expect(formatPct1(27.6, true)).toBe('+27.6%');
    expect(formatPct2(-8.444)).toBe('-8.44%');
    expect(formatSignedEUR(1234.5)).toBe('+€1,234.50');
    expect(formatCompactEUR(10000)).toBe('€10k');
    expect(formatLocaleDate(DATE, { day: '2-digit', month: 'long', year: 'numeric' })).toBe('16 December 2026');
    // en-GB keeps day/month/year, the order the date inputs parse.
    expect(formatLocaleDate(DATE)).toBe('16/12/2026');
  });

  it('switches back to French without reusing an English formatter', async () => {
    await i18n.changeLanguage('en');
    expect(formatEUR(1)).toBe('€1.00');
    await i18n.changeLanguage('fr');
    expect(plain(formatEUR(1))).toBe('1,00 €');
  });
});
