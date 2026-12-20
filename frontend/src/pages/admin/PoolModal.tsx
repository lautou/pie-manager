// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from '@patternfly/react-core';
import type { PoolFormState, PoolStrategy } from './usePoolForm';

/**
 * Popup creating a pool (id 0) or editing an existing one, open while `form.editingPool` is set,
 * with `children` (the pool's products panel) below its fields. A new pool has no products yet:
 * a hint says they come once it is saved. Closing it (✕ or Cancel) discards unsaved fields.
 */
export default function PoolModal({ form, children }: {
  form: PoolFormState;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const pool = form.editingPool;
  return (
    <Modal variant={ModalVariant.medium} isOpen={pool !== null} onClose={form.cancel}>
      {pool && <>
        <ModalHeader title={pool.id === 0 ? t('pools.newPool') : `${t('pools.editPool')} — ${pool.name}`} />
        <ModalBody>
          {form.error && <Alert variant="danger" isInline title={form.error} className="adm-alert-below" />}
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
          </div>
          {pool.id === 0 ? <p className="adm-hint">{t('pools.productsAfterSave')}</p> : children}
        </ModalBody>
        <ModalFooter>
          <Button variant="primary" onClick={form.save}>{t('common.save')}</Button>
          <Button variant="link" onClick={form.cancel}>{t('common.cancel')}</Button>
        </ModalFooter>
      </>}
    </Modal>
  );
}
