// SPDX-License-Identifier: AGPL-3.0-or-later
/** Inline editor of a broker row: commission tiers, allowed products or FX commission tab. */
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import type { Broker, Product } from '../../types';
import AllowedTickersEditor from './AllowedTickersEditor';
import { startFxEdit, startTickersEdit, type CommissionEditor } from './commissionEditActions';
import './globalConfig.css';

interface Props {
  acc: Broker;
  editor: CommissionEditor;
  allProducts: Product[];
}

function TierGridEditor({ editor }: { editor: CommissionEditor }) {
  const { t } = useTranslation();
  const { tiers, setTiers } = editor;
  return (
    <div className="gc-tier-grid">
      <table className="gc-tier-table">
        <thead>
          <tr className="gc-thead-row">
            <th className="gc-tier-th gc-tier-th-label">{t('brokers.commission.upTo')}</th>
            <th className="gc-tier-th gc-tier-th-label">{t('brokers.commission.type')}</th>
            <th className="gc-tier-th gc-tier-th-label">{t('brokers.commission.amountOrRate')}</th>
            <th className="gc-tier-th"></th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((tier, i) => (
            <tr key={i} className="gc-tier-row">
              <td className="gc-tier-td">
                <input type="number" min={0} step={1} value={tier.up_to} placeholder={t('brokers.commission.unlimited')} onFocus={(e) => e.target.select()} onChange={(e) => { const u = [...tiers]; u[i] = { ...u[i], up_to: e.target.value }; setTiers(u); }} className="gc-tier-input gc-tier-input-w90" />
              </td>
              <td className="gc-tier-td">
                <select value={tier.type} onChange={(e) => { const u = [...tiers]; u[i] = { ...u[i], type: e.target.value as 'flat' | 'percent' }; setTiers(u); }} className="gc-tier-input">
                  <option value="flat">{t('brokers.commission.flat')}</option>
                  <option value="percent">{t('brokers.commission.percent')}</option>
                </select>
              </td>
              <td className="gc-tier-td">
                <div className="gc-tier-value">
                  <input type="number" min={0} step={tier.type === 'percent' ? 0.001 : 0.01} value={tier.value} onFocus={(e) => e.target.select()} onChange={(e) => { const u = [...tiers]; u[i] = { ...u[i], value: e.target.value }; setTiers(u); }} className="gc-tier-input gc-tier-input-w80" />
                  <span className="gc-tier-unit">{tier.type === 'flat' ? '€' : '%'}</span>
                </div>
              </td>
              <td className="gc-tier-td">
                <button type="button" onClick={() => setTiers(tiers.filter((_, j) => j !== i))} className="gc-tier-remove">×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => setTiers([...tiers, { up_to: '', type: 'flat', value: '' }])} className="gc-tier-add">+ {t('brokers.commission.addTier')}</button>
      {tiers.length === 0 && <p className="gc-tier-empty">{t('brokers.commission.emptyGrid')}</p>}
    </div>
  );
}

function FxCommissionEditor({ editor }: { editor: CommissionEditor }) {
  const { t } = useTranslation();
  const { fxMonthlyFree, setFxMonthlyFree, fxAboveRate, setFxAboveRate, fxWeekendRate, setFxWeekendRate } = editor;
  return (
    <div className="gc-fx-editor">
      <div className="gc-fx-hint">{t('brokers.fx.emptyToDisable')}</div>
      <div className="gc-fx-fields">
        <label>{t('brokers.fx.monthlyFree')}<input type="number" min={0} step={1} value={fxMonthlyFree} placeholder={t('common.example', { value: '1000' })} onFocus={(e) => e.target.select()} onChange={(e) => setFxMonthlyFree(e.target.value)} className="gc-fx-input" /></label>
        <label>{t('brokers.fx.aboveRate')}<input type="number" min={0} step={0.01} value={fxAboveRate} placeholder={t('common.example', { value: '1.00' })} onFocus={(e) => e.target.select()} onChange={(e) => setFxAboveRate(e.target.value)} className="gc-fx-input" /></label>
        <label>{t('brokers.fx.weekendRate')}<input type="number" min={0} step={0.01} value={fxWeekendRate} placeholder={t('common.example', { value: '1.00' })} onFocus={(e) => e.target.select()} onChange={(e) => setFxWeekendRate(e.target.value)} className="gc-fx-input" /></label>
      </div>
    </div>
  );
}

export default function CommissionRowEditor({ acc, editor, allProducts }: Props) {
  const { t } = useTranslation();
  const { editMode, setEditMode, setEditingId, setTiers, tiersFromSchedule, saving, handleSave } = editor;

  return (
    <div className="gc-row-editor">
      <div className="gc-row-editor-tabs">
        <Button size="sm" variant={editMode === 'commission' ? 'primary' : 'tertiary'} onClick={() => { setEditMode('commission'); setTiers(tiersFromSchedule(acc.commission_schedule)); }}>{t('brokers.commission.tab')}</Button>
        <Button size="sm" variant={editMode === 'tickers' ? 'primary' : 'tertiary'} onClick={() => startTickersEdit(editor, acc)}>{t('brokers.commission.productsTab')}</Button>
        <Button size="sm" variant={editMode === 'fx' ? 'primary' : 'tertiary'} onClick={() => startFxEdit(editor, acc)}>{t('brokers.fx.title')}</Button>
      </div>
      {editMode === 'commission' ? (
        <TierGridEditor editor={editor} />
      ) : editMode === 'tickers' ? (
        <AllowedTickersEditor editor={editor} allProducts={allProducts} />
      ) : (
        <FxCommissionEditor editor={editor} />
      )}
      <div className="gc-row-editor-actions">
        <Button variant="primary" size="sm" isLoading={saving} isDisabled={saving} onClick={handleSave}>{t('common.save')}</Button>
        <Button variant="link" size="sm" isDisabled={saving} onClick={() => setEditingId(null)}>{t('common.cancel')}</Button>
      </div>
    </div>
  );
}
