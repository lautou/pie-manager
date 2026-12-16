// SPDX-License-Identifier: AGPL-3.0-or-later
/** Add / edit product modal: ticker (immutable once created), name, category, type, currency. */
import { useTranslation } from 'react-i18next';
import { Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from '@patternfly/react-core';
import { INSTRUMENT_TYPE_GOLD } from '../../utils/productConstants';
import { valueLabel } from '../../utils/valueLabels';

const PRODUCT_CATEGORIES = ['Actif', 'Frais'] as const;
const INSTRUMENT_TYPES = ['ETF', 'SICAV/FCP', 'Action', 'Obligation', INSTRUMENT_TYPE_GOLD, 'Cash'] as const;
const FEE_TYPES = ['Courtage', 'Tenue de compte', 'Intérêts négatifs', 'Bourse', 'TTF', 'Impôts', 'Conversion'] as const;

export type ProductForm = { ticker: string; name: string; category: string; instrument_type: string; fee_type: string; currency: string };
export const EMPTY_FORM: ProductForm = { ticker: '', name: '', category: 'Actif', instrument_type: '', fee_type: '', currency: 'EUR' };

interface Props {
  mode: 'add' | 'edit' | null;
  /** Ticker of the product being edited, shown in the edit title. */
  editingTicker: string | undefined;
  form: ProductForm;
  setForm: React.Dispatch<React.SetStateAction<ProductForm>>;
  formError: string;
  onSave: () => void;
  onClose: () => void;
}

const inputSt: React.CSSProperties = { padding: '4px 8px', borderRadius: 4, border: '1px solid #ccc', fontSize: '0.9rem', width: '100%' };
const labelSt: React.CSSProperties = { fontSize: '0.85rem', fontWeight: 600, display: 'block', marginBottom: 4 };
const required = <span style={{ color: '#C9190B' }}>*</span>;

export default function ProductFormModal({ mode, editingTicker, form, setForm, formError, onSave, onClose }: Props) {
  const { t } = useTranslation();
  return (
    <Modal variant={ModalVariant.medium}
      isOpen={mode !== null} onClose={onClose}>
      <ModalHeader title={mode === 'add' ? t('configGenerale.newProduct') : `${t('configGenerale.editProduct')} — ${editingTicker}`} />
      <ModalBody>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div>
          <label style={labelSt}>{t('configGenerale.fields.ticker')} {mode === 'add' && required}</label>
          {mode === 'add' ? (
            <input aria-label={t('configGenerale.fields.ticker')} value={form.ticker} onChange={e => setForm(f => ({ ...f, ticker: e.target.value.toUpperCase() }))} placeholder={t('common.example', { value: 'AAPL' })} style={inputSt} />
          ) : (
            <input aria-label={t('configGenerale.fields.ticker')} value={form.ticker} disabled style={{ ...inputSt, background: '#f5f5f5', color: '#6A6E73' }} />
          )}
        </div>
        <div>
          <label style={labelSt}>{t('configGenerale.fields.name')} {required}</label>
          <input aria-label={t('configGenerale.fields.name')} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder={t('common.example', { value: 'Apple Inc.' })} style={inputSt} />
        </div>
        <div>
          <label style={labelSt}>{t('configGenerale.fields.category')} {required}</label>
          <select aria-label={t('configGenerale.fields.category')} value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value, instrument_type: '', fee_type: '' }))} style={inputSt}>
            {PRODUCT_CATEGORIES.map(c => <option key={c} value={c}>{valueLabel(t, 'category', c)}</option>)}
          </select>
        </div>
        {form.category === 'Actif' && (
          <div>
            <label style={labelSt}>{t('configGenerale.fields.instrumentType')}</label>
            <select aria-label={t('configGenerale.fields.instrumentType')} value={form.instrument_type} onChange={e => setForm(f => ({ ...f, instrument_type: e.target.value }))} style={inputSt}>
              <option value="">—</option>
              {INSTRUMENT_TYPES.map(it => <option key={it} value={it}>{valueLabel(t, 'instrumentType', it)}</option>)}
            </select>
          </div>
        )}
        {form.category === 'Frais' && (
          <div>
            <label style={labelSt}>{t('configGenerale.fields.feeType')}</label>
            <select aria-label={t('configGenerale.fields.feeType')} value={form.fee_type} onChange={e => setForm(f => ({ ...f, fee_type: e.target.value }))} style={inputSt}>
              <option value="">—</option>
              {FEE_TYPES.map(ft => <option key={ft} value={ft}>{valueLabel(t, 'feeType', ft)}</option>)}
            </select>
          </div>
        )}
        <div>
          <label style={labelSt}>{t('configGenerale.fields.currency')} {required}</label>
          <input aria-label={t('configGenerale.fields.currency')} value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value.toUpperCase() }))} placeholder={t('common.example', { value: 'EUR' })} style={inputSt} />
        </div>
        {formError && <div style={{ color: '#C9190B', fontSize: '0.85rem' }}>{formError}</div>}
      </div>
      </ModalBody>
      <ModalFooter>
        <Button key="save" variant="primary" onClick={onSave}>{t('common.save')}</Button>
        <Button key="cancel" variant="link" onClick={onClose}>{t('common.cancel')}</Button>
      </ModalFooter>
    </Modal>
  );
}
