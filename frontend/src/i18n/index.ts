// SPDX-License-Identifier: AGPL-3.0-or-later
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fr from './locales/fr.json';
import en from './locales/en.json';
import es from './locales/es.json';
import { isAppLanguage, localeFor, persistLanguage, storedLanguage } from './language';

const initialLanguage = storedLanguage();

i18n.use(initReactI18next).init({
  resources: {
    fr: { translation: fr },
    en: { translation: en },
    es: { translation: es },
  },
  lng: initialLanguage,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  initAsync: false, // synchronous init so t() works before first render in tests
});

document.documentElement.lang = initialLanguage;

// Every change (the masthead switcher) is remembered for the next visit.
i18n.on('languageChanged', (language) => {
  if (isAppLanguage(language)) persistLanguage(language);
});

/** Locale of the current UI language ('fr-FR', 'en-GB' or 'es-ES'), for Intl and toLocale* calls. */
export const appLocale = (): string => localeFor(i18n.language);

export default i18n;
