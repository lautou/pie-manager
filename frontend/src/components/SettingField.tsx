// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@patternfly/react-core';
import { useSetSystemSetting, useSystemSetting } from '../api/queries';
import { extractApiErrorMessage } from '../utils/errors';
import { SAVED_FLASH_MS, useFlashFlag } from '../hooks/useFlashFlag';
import '../pages/globalConfig/globalConfig.css';

/** A single SystemSetting-backed labeled input + save button. Seeds its initial value from
 * `defaultValue` until a saved override exists, matching the pattern already established by
 * the "Taux TTF" card (pages/globalConfig/TtfRateCard.tsx). */
export default function SettingField({ settingKey, label, defaultValue, type = 'text' }: {
  settingKey: string; label: string; defaultValue: string; type?: 'text' | 'number';
}) {
  const { t } = useTranslation();
  const { data: setting } = useSystemSetting(settingKey);
  const setSetting = useSetSystemSetting();
  const [value, setValue] = useState(defaultValue);
  const [saved, flashSaved] = useFlashFlag(SAVED_FLASH_MS);
  const [error, setError] = useState('');

  useEffect(() => {
    if (setting?.value) setValue(setting.value);
  }, [setting]);

  const save = async () => {
    setError('');
    try {
      await setSetting.mutateAsync({ key: settingKey, value });
    } catch (e) {
      setError(extractApiErrorMessage(e, t('error.saveError')));
      return;
    }
    flashSaved();
  };

  return (
    <div className="gc-setting-row">
      <label className="gc-setting-label">{label}</label>
      <input
        type={type}
        value={value}
        aria-label={label}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
        className="gc-setting-input"
      />
      <button
        onClick={save}
        disabled={setSetting.isPending}
        className="gc-primary-btn gc-setting-save"
      >
        {setSetting.isPending ? `${t('common.save')}…` : saved ? `✓ ${t('common.save')}` : t('common.save')}
      </button>
      {error && <Alert variant="danger" isInline isPlain title={error} />}
    </div>
  );
}
