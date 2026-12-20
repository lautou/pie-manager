// SPDX-License-Identifier: AGPL-3.0-or-later
import { ToggleGroup, ToggleGroupItem } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '../i18n/language';

/** FR/EN/ES selector shown in every masthead. i18n/index.ts remembers the choice. */
export default function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  return (
    <ToggleGroup isCompact aria-label={t('app.language')} className="language-switcher">
      {SUPPORTED_LANGUAGES.map((lng) => (
        <ToggleGroupItem
          key={lng}
          text={lng.toUpperCase()}
          buttonId={`language-${lng}`}
          aria-label={t(`app.languages.${lng}`)}
          isSelected={i18n.language === lng}
          onChange={() => { void i18n.changeLanguage(lng); }}
        />
      ))}
    </ToggleGroup>
  );
}
