// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, afterEach, vi } from 'vitest';
import i18n, { appLocale } from './index';
import {
  DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, isAppLanguage, localeFor, persistLanguage, storedLanguage,
} from './language';

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('fr');
  window.localStorage.clear();
});

describe('storedLanguage', () => {
  it('defaults to French when nothing is stored', () => {
    expect(storedLanguage()).toBe('fr');
    expect(DEFAULT_LANGUAGE).toBe('fr');
  });

  it('returns the stored language', () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
    expect(storedLanguage()).toBe('en');
  });

  it('ignores an unknown stored value', () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'de');
    expect(storedLanguage()).toBe('fr');
  });

  it('falls back to French when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('disabled'); });
    expect(storedLanguage()).toBe('fr');
  });
});

describe('persistLanguage', () => {
  it('stores the language and tags the document', () => {
    persistLanguage('en');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('still tags the document when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('disabled'); });
    persistLanguage('en');
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('localeFor / isAppLanguage', () => {
  it('maps each language to its formatting locale, French by default', () => {
    expect(localeFor('fr')).toBe('fr-FR');
    expect(localeFor('en')).toBe('en-GB');
    expect(localeFor('es')).toBe('es-ES');
    expect(localeFor('de')).toBe('fr-FR');
    expect(localeFor(undefined)).toBe('fr-FR');
  });

  it('accepts only the supported languages', () => {
    expect(isAppLanguage('en')).toBe(true);
    expect(isAppLanguage('en-US')).toBe(false);
    expect(isAppLanguage(null)).toBe(false);
  });
});

describe('i18n instance', () => {
  it('starts in French with the document tagged fr', () => {
    expect(i18n.language).toBe('fr');
    expect(appLocale()).toBe('fr-FR');
  });

  it.each([
    ['en', 'en-GB', 'Language'],
    ['es', 'es-ES', 'Idioma'],
  ])('remembers a change to %s and formats in its locale', async (language, locale, label) => {
    await i18n.changeLanguage(language);
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe(language);
    expect(document.documentElement.lang).toBe(language);
    expect(appLocale()).toBe(locale);
    expect(i18n.t('app.language')).toBe(label);
  });

  it('does not remember an unsupported language', async () => {
    await i18n.changeLanguage('de');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
    expect(appLocale()).toBe('fr-FR');
  });
});
