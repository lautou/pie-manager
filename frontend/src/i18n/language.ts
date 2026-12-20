// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The UI language (French, English or Spanish) and the locale every number and date is formatted in.
 * The choice is kept in localStorage; French is the default.
 *
 * Never write a 'fr-FR' literal elsewhere: format through `appLocale()` (or utils/format.ts),
 * so figures follow the selected language.
 */

export const SUPPORTED_LANGUAGES = ['fr', 'en', 'es'] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: AppLanguage = 'fr';
export const LANGUAGE_STORAGE_KEY = 'pie-language';

const LOCALES: Record<AppLanguage, string> = {
  fr: 'fr-FR',
  // en-GB keeps the day/month/year order, so dd/mm/yyyy date inputs read the same in both.
  en: 'en-GB',
  es: 'es-ES',
};

export const isAppLanguage = (value: unknown): value is AppLanguage =>
  SUPPORTED_LANGUAGES.includes(value as AppLanguage);

/** The stored language, or French when none (or an unknown value) is stored. */
export function storedLanguage(): AppLanguage {
  try {
    const value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isAppLanguage(value) ? value : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE; // storage disabled (private mode): fall back silently
  }
}

/** Remember the language and tag the document with it (screen readers, hyphenation). */
export function persistLanguage(language: AppLanguage): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // storage disabled: the choice lasts for this session only
  }
  document.documentElement.lang = language;
}

/** The language's locale ('fr-FR', 'en-GB', 'es-ES'), French's for an unknown one. Read at
 *  call time, never cached. */
export function localeFor(language: string | undefined): string {
  return isAppLanguage(language) ? LOCALES[language] : LOCALES[DEFAULT_LANGUAGE];
}
