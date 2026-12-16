// SPDX-License-Identifier: AGPL-3.0-or-later
/** Inline editor of a broker row: commission tiers, allowed products or FX commission tab. */
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import type { Broker, Product } from '../../types';
import AllowedTickersEditor from './AllowedTickersEditor';
import { startFxEdit, startTickersEdit, type CommissionEditor } from './commissionEditActions';

interface Props {
  acc: Broker;
  editor: CommissionEditor;
  allProducts: Product[];
}

const tierThSt: React.CSSProperties = { padding: '4px 6px', textAlign: 'left', borderBottom: '1px solid #ddd', color: '#6A6E73' };
const tierInputSt: React.CSSProperties = { padding: '2px 4px', border: '1px solid #ccc', borderRadius: 3, fontSize: '0.82rem' };
const fxInputSt: React.CSSProperties = { display: 'block', width: '100%', padding: '4px 6px', border: '1px solid #ccc', borderRadius: 4, marginTop: 2 };

function TierGridEditor({ editor }: { editor: CommissionEditor }) {
  const { t } = useTranslation();
  const { tiers, setTiers } = editor;
  return (
    <div style={{ marginBottom: 6 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', marginBottom: 4 }}>
        <thead>
          <tr style={{ background: '#f5f5f5' }}>
            <th style={tierThSt}>{t('brokers.commission.upTo')}</th>
            <th style={tierThSt}>{t('brokers.commission.type')}</th>
            <th style={tierThSt}>{t('brokers.commission.amountOrRate')}</th>
            <th style={{ padding: '4px 6px', borderBottom: '1px solid #ddd' }}></th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((tier, i) => (
            <tr key={i} style={{ borderBottom: '1px solid #f0f0f0' }}>
              <td style={{ padding: '3px 4px' }}>
                <input type="number" min={0} step={1} value={tier.up_to} placeholder={t('brokers.commission.unlimited')} onFocus={(e) => e.target.select()} onChange={(e) => { const u = [...tiers]; u[i] = { ...u[i], up_to: e.target.value }; setTiers(u); }} style={{ width: '90px', ...tierInputSt }} />
              </td>
              <td style={{ padding: '3px 4px' }}>
                <select value={tier.type} onChange={(e) => { const u = [...tiers]; u[i] = { ...u[i], type: e.target.value as 'flat' | 'percent' }; setTiers(u); }} style={tierInputSt}>
                  <option value="flat">{t('brokers.commission.flat')}</option>
                  <option value="percent">{t('brokers.commission.percent')}</option>
                </select>
              </td>
              <td style={{ padding: '3px 4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  <input type="number" min={0} step={tier.type === 'percent' ? 0.001 : 0.01} value={tier.value} onFocus={(e) => e.target.select()} onChange={(e) => { const u = [...tiers]; u[i] = { ...u[i], value: e.target.value }; setTiers(u); }} style={{ width: '80px', ...tierInputSt }} />
                  <span style={{ fontSize: '0.75rem', color: '#6A6E73' }}>{tier.type === 'flat' ? '€' : '%'}</span>
                </div>
              </td>
              <td style={{ padding: '3px 4px' }}>
                <button type="button" onClick={() => setTiers(tiers.filter((_, j) => j !== i))} style={{ background: '#FAEAE8', border: '1px solid #C9190B', color: '#C9190B', borderRadius: 3, padding: '2px 6px', cursor: 'pointer', fontSize: '0.75rem' }}>×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => setTiers([...tiers, { up_to: '', type: 'flat', value: '' }])} style={{ background: '#f0f8ff', border: '1px solid #0066CC', color: '#0066CC', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: '0.78rem' }}>+ {t('brokers.commission.addTier')}</button>
      {tiers.length === 0 && <p style={{ fontSize: '0.78rem', color: '#6A6E73', marginTop: 4 }}>{t('brokers.commission.emptyGrid')}</p>}
    </div>
  );
}

function FxCommissionEditor({ editor }: { editor: CommissionEditor }) {
  const { t } = useTranslation();
  const { fxMonthlyFree, setFxMonthlyFree, fxAboveRate, setFxAboveRate, fxWeekendRate, setFxWeekendRate } = editor;
  return (
    <div style={{ fontSize: '0.85rem' }}>
      <div style={{ fontSize: '0.78rem', color: '#6A6E73', marginBottom: 8 }}>{t('brokers.fx.emptyToDisable')}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 6 }}>
        <label>{t('brokers.fx.monthlyFree')}<input type="number" min={0} step={1} value={fxMonthlyFree} placeholder={t('common.example', { value: '1000' })} onFocus={(e) => e.target.select()} onChange={(e) => setFxMonthlyFree(e.target.value)} style={fxInputSt} /></label>
        <label>{t('brokers.fx.aboveRate')}<input type="number" min={0} step={0.01} value={fxAboveRate} placeholder={t('common.example', { value: '1.00' })} onFocus={(e) => e.target.select()} onChange={(e) => setFxAboveRate(e.target.value)} style={fxInputSt} /></label>
        <label>{t('brokers.fx.weekendRate')}<input type="number" min={0} step={0.01} value={fxWeekendRate} placeholder={t('common.example', { value: '1.00' })} onFocus={(e) => e.target.select()} onChange={(e) => setFxWeekendRate(e.target.value)} style={fxInputSt} /></label>
      </div>
    </div>
  );
}

export default function CommissionRowEditor({ acc, editor, allProducts }: Props) {
  const { t } = useTranslation();
  const { editMode, setEditMode, setEditingId, setTiers, tiersFromSchedule, saving, handleSave } = editor;

  return (
    <div style={{ minWidth: 260 }}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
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
      <div style={{ display: 'flex', gap: 6 }}>
        <Button variant="primary" size="sm" isLoading={saving} isDisabled={saving} onClick={handleSave}>{t('common.save')}</Button>
        <Button variant="link" size="sm" isDisabled={saving} onClick={() => setEditingId(null)}>{t('common.cancel')}</Button>
      </div>
    </div>
  );
}
