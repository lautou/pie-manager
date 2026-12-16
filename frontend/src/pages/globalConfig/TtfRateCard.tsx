// SPDX-License-Identifier: AGPL-3.0-or-later
/** "Taux TTF" card: edits the `ttf_rate` system setting (stored as a fraction, typed in %). */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Card, CardBody, CardTitle } from '@patternfly/react-core';
import { useSystemSetting, useSetSystemSetting } from '../../api/queries';
import { extractApiErrorMessage } from '../../utils/errors';

export default function TtfRateCard() {
  const { t } = useTranslation();
  const { data: ttfSetting } = useSystemSetting('ttf_rate');
  const setSettingMutation = useSetSystemSetting();
  const [ttfRate, setTtfRate] = useState<string>('0.40');
  const [ttfSaved, setTtfSaved] = useState(false);
  const [ttfError, setTtfError] = useState('');

  useEffect(() => {
    if (ttfSetting?.value) {
      setTtfRate((parseFloat(ttfSetting.value) * 100).toFixed(2));
    }
  }, [ttfSetting]);

  const saveTTF = async () => {
    setTtfError('');
    try {
      await setSettingMutation.mutateAsync({ key: 'ttf_rate', value: String(parseFloat(ttfRate) / 100) });
    } catch (e) {
      setTtfError(extractApiErrorMessage(e, t('error.saveError')));
      return;
    }
    setTtfSaved(true);
    setTimeout(() => setTtfSaved(false), 2000);
  };

  return (
    <Card style={{ maxWidth: 600, marginBottom: '1.5rem' }}>
      <CardTitle>📊 {t('configGenerale.ttfCard.title')}</CardTitle>
      <CardBody>
        <p style={{ fontSize: '0.85rem', color: '#6A6E73', marginBottom: '1rem' }}>
          {t('configGenerale.ttfCard.description')}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="number" min={0} max={5} step={0.01}
              value={ttfRate}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setTtfRate(e.target.value)}
              style={{ width: 80, padding: '6px 8px', border: '1px solid #ccc', borderRadius: 4, fontSize: '1rem' }}
            />
            <span style={{ fontSize: '0.9rem', color: '#6A6E73' }}>%</span>
          </div>
          <button
            onClick={saveTTF}
            disabled={setSettingMutation.isPending}
            style={{ padding: '6px 16px', background: '#0066CC', color: 'white', border: 'none',
              borderRadius: 4, cursor: 'pointer', fontSize: '0.9rem' }}
          >
            {setSettingMutation.isPending ? `${t('common.save')}…` : ttfSaved ? `✓ ${t('common.save')}` : t('common.save')}
          </button>
        </div>
        {ttfError && <Alert variant="danger" isInline title={t('error.saveFailed')} style={{ marginTop: '0.75rem' }}>{ttfError}</Alert>}
        <p style={{ fontSize: '0.75rem', color: '#6A6E73', marginTop: '0.5rem' }}>
          {t('configGenerale.ttfCard.current')}
        </p>
      </CardBody>
    </Card>
  );
}
