// SPDX-License-Identifier: AGPL-3.0-or-later
/** "Taux TTF" card: edits the `ttf_rate` system setting (stored as a fraction, typed in %). */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Card, CardBody, CardTitle } from '@patternfly/react-core';
import { useSystemSetting, useSetSystemSetting } from '../../api/queries';
import { extractApiErrorMessage } from '../../utils/errors';
import { SAVED_FLASH_MS, useFlashFlag } from '../../hooks/useFlashFlag';
import './globalConfig.css';

export default function TtfRateCard() {
  const { t } = useTranslation();
  const { data: ttfSetting } = useSystemSetting('ttf_rate');
  const setSettingMutation = useSetSystemSetting();
  const [ttfRate, setTtfRate] = useState<string>('0.40');
  const [ttfSaved, flashTtfSaved] = useFlashFlag(SAVED_FLASH_MS);
  const [ttfError, setTtfError] = useState('');

  useEffect(() => {
    if (ttfSetting?.value) {
      setTtfRate((parseFloat(ttfSetting.value) * 100).toFixed(2));
    }
  }, [ttfSetting]);

  const saveTTF = async () => {
    setTtfError('');
    // An empty or non-numeric field would otherwise be stored as "NaN".
    const pct = ttfRate.trim() === '' ? NaN : Number(ttfRate);
    if (!Number.isFinite(pct) || pct < 0) {
      setTtfError(t('configGenerale.ttfCard.invalidRate'));
      return;
    }
    try {
      await setSettingMutation.mutateAsync({ key: 'ttf_rate', value: String(pct / 100) });
    } catch (e) {
      setTtfError(extractApiErrorMessage(e, t('error.saveError')));
      return;
    }
    flashTtfSaved();
  };

  return (
    <Card className="gc-ttf-card">
      <CardTitle>📊 {t('configGenerale.ttfCard.title')}</CardTitle>
      <CardBody>
        <p className="gc-section-desc">
          {t('configGenerale.ttfCard.description')}
        </p>
        <div className="gc-ttf-row">
          <div className="gc-ttf-field">
            <input
              type="number" min={0} max={5} step={0.01}
              value={ttfRate}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setTtfRate(e.target.value)}
              className="gc-ttf-input"
            />
            <span className="gc-ttf-unit">%</span>
          </div>
          <button
            onClick={saveTTF}
            disabled={setSettingMutation.isPending}
            className="gc-primary-btn gc-ttf-save"
          >
            {setSettingMutation.isPending ? `${t('common.save')}…` : ttfSaved ? `✓ ${t('common.save')}` : t('common.save')}
          </button>
        </div>
        {ttfError && <Alert variant="danger" isInline title={t('error.saveFailed')} className="gc-alert-above">{ttfError}</Alert>}
        <p className="gc-ttf-note">
          {t('configGenerale.ttfCard.current')}
        </p>
      </CardBody>
    </Card>
  );
}
