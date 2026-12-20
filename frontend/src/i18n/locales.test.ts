// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The locale files (French, English, Spanish) must stay in step, and every key the code asks
 * for must exist: a missing key renders as its raw dotted name on screen.
 */
import { describe, it, expect } from 'vitest';
import fr from './locales/fr.json';
import en from './locales/en.json';
import es from './locales/es.json';

type Tree = { [key: string]: string | Tree };

const flatten = (tree: Tree, prefix = ''): Record<string, string> =>
  Object.entries(tree).reduce<Record<string, string>>((acc, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'string' ? { ...acc, [path]: value } : { ...acc, ...flatten(value, path) };
  }, {});

const frKeys = flatten(fr as Tree);
// Every other locale is checked against the French one, the reference.
const OTHER_LOCALES = { en: flatten(en as Tree), es: flatten(es as Tree) };
const ALL_LOCALES = { fr: frKeys, ...OTHER_LOCALES };

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

describe('locale files', () => {
  it.each(Object.entries(OTHER_LOCALES))('have the same keys in French and %s', (_lang, keys) => {
    expect(Object.keys(keys).sort()).toEqual(Object.keys(frKeys).sort());
  });

  it.each(Object.entries(ALL_LOCALES))('have no empty value in %s', (_lang, keys) => {
    const empty = Object.entries(keys).filter(([, value]) => value.trim() === '').map(([key]) => key);
    expect(empty).toEqual([]);
  });

  it.each(Object.entries(OTHER_LOCALES))('use the French {{placeholders}} in %s', (_lang, keys) => {
    const mismatched = Object.keys(frKeys)
      .filter((key) => JSON.stringify(placeholders(frKeys[key])) !== JSON.stringify(placeholders(keys[key] ?? '')));
    expect(mismatched).toEqual([]);
  });
});

// ── Every literal key used in the source exists ────────────────────────────

// Every source file's text, through Vite (no Node API in the browser-typed test project).
const SOURCES = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], {
  query: '?raw', import: 'default', eager: true,
});

// t('a.b'), i18n.t('a.b'), i18nKey="a.b": literal keys only, template keys can't be checked.
const KEY_PATTERNS = [/\bt\(\s*'([\w.]+)'/g, /\bt\(\s*"([\w.]+)"/g, /i18nKey="([\w.]+)"/g];

const usedKeys = Object.entries(SOURCES).flatMap(([file, text]) =>
  KEY_PATTERNS.flatMap((re) => [...text.matchAll(re)].map((m) => ({ key: m[1], file }))));

// A plural key ('x' used with { count }) is stored as x_one / x_other.
const exists = (key: string) => key in frKeys || `${key}_one` in frKeys || `${key}_other` in frKeys;

describe('keys used in the source', () => {
  it('finds the t() calls (guards the scan itself)', () => {
    expect(usedKeys.length).toBeGreaterThan(500);
  });

  it('all exist in the locale files', () => {
    const missing = usedKeys.filter(({ key }) => !exists(key)).map(({ key, file }) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });
});
