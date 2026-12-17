// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import type { Pool } from '../../types';
import type { PoolFormState, PoolStrategy } from './usePoolForm';

/** Inline form creating a pool (id 0) or editing an existing one. */
export default function PoolForm({ editingPool, form }: { editingPool: Pool; form: PoolFormState }) {
  const { t } = useTranslation();
  return (
    <div className="adm-pool-form">
      <strong className="adm-strong">{editingPool.id === 0 ? t('pools.newPool') : `${t('pools.editPool')} — ${editingPool.name}`}</strong>
      <div className="adm-pool-form-fields">
        <div><label className="adm-label">{t('pools.fields.name')}</label>
          <input value={form.name} onChange={e => form.setName(e.target.value)} className="adm-input adm-input-w160" /></div>
        <div><label className="adm-label">{t('pools.fields.strategy')}</label>
          <select value={form.strategy} onChange={e => form.setStrategy(e.target.value as PoolStrategy)} className="adm-input">
            <option value="Offensive">{t('pools.strategies.offensive')}</option>
            <option value="Defensive">{t('pools.strategies.defensive')}</option>
          </select></div>
        <div><label className="adm-label">{t('pools.fields.target')}</label>
          <input type="number" value={form.target} onChange={e => form.setTarget(e.target.value)} className="adm-input adm-input-w70" min={1} max={100} /></div>
        <div><label className="adm-label">{t('pools.fields.color')}</label>
          <div className="adm-color-row">
            <input type="color" value={form.color} onChange={e => form.setColor(e.target.value)}
              className="adm-color-input" />
            <span className="adm-mono-hint">{form.color}</span>
          </div>
        </div>
        <div className="adm-form-actions">
          <Button variant="primary" size="sm" onClick={form.save}>{t('common.save')}</Button>
          <Button variant="secondary" size="sm" onClick={form.cancel}>{t('common.cancel')}</Button>
        </div>
      </div>
      {form.error && <div className="adm-error">{form.error}</div>}
    </div>
  );
}
