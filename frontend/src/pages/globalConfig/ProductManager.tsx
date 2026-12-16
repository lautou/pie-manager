// SPDX-License-Identifier: AGPL-3.0-or-later
/** Products and fee products table: sortable list, TTF eligibility, add / edit / delete. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@patternfly/react-core';
import { PencilAltIcon, PlusCircleIcon, TrashIcon } from '@patternfly/react-icons';
import { useProducts, useCreateProduct, useUpdateProduct, useDeleteProduct } from '../../api/queries';
import ConfirmModal from '../../components/ConfirmModal';
import TickerLink from '../../components/TickerLink';
import EtfCompositionModal from '../../components/EtfCompositionModal';
import type { Product } from '../../types';
import { extractApiErrorMessage } from '../../utils/errors';
import { valueLabel } from '../../utils/valueLabels';
import ProductFormModal, { EMPTY_FORM, type ProductForm } from './ProductFormModal';

type ProductSortCol = 'ticker' | 'name' | 'category' | 'currency';

const tdSt: React.CSSProperties = { padding: '6px 8px', fontSize: '0.9rem', borderBottom: '1px solid #eee' };
const btnSm = (extra?: React.CSSProperties): React.CSSProperties => ({ padding: '3px 8px', borderRadius: 4, cursor: 'pointer', fontSize: '0.8rem', border: 'none', ...extra });
const thSt: React.CSSProperties = { padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: '0.85rem', color: '#6A6E73', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' };
const plainThSt: React.CSSProperties = { padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: '0.85rem', color: '#6A6E73' };

export default function ProductManager() {
  const { t } = useTranslation();
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct();
  const deleteProduct = useDeleteProduct();
  const { data: products = [], refetch } = useProducts();

  const [modalMode, setModalMode] = useState<'add' | 'edit' | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [deleteError, setDeleteError] = useState<{ ticker: string; message: string } | null>(null);
  const [ttfError, setTtfError] = useState('');
  const [productDeleteTarget, setProductDeleteTarget] = useState<Product | null>(null);
  const [isDeletingProduct, setIsDeletingProduct] = useState(false);
  const [sortCol, setSortCol] = useState<ProductSortCol>('ticker');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [compositionTicker, setCompositionTicker] = useState<string | null>(null);

  const toggleSort = (col: ProductSortCol) => {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortCol(col); setSortDir('asc'); }
  };

  const sortedProducts = [...products].sort((a, b) => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return (a[sortCol] as string).localeCompare(b[sortCol] as string) * dir;
  });

  const openAdd = () => { setForm(EMPTY_FORM); setFormError(''); setEditingProduct(null); setModalMode('add'); };
  const openEdit = (p: Product) => { setForm({ ticker: p.ticker, name: p.name, category: p.category, instrument_type: p.instrument_type ?? '', fee_type: p.fee_type ?? '', currency: p.currency }); setFormError(''); setEditingProduct(p); setModalMode('edit'); };
  const closeModal = () => { setModalMode(null); setEditingProduct(null); setFormError(''); };

  const handleSave = async () => {
    if (!form.ticker.trim()) { setFormError(t('configGenerale.validation.tickerRequired')); return; }
    if (!form.name.trim()) { setFormError(t('configGenerale.validation.nameRequired')); return; }
    if (!form.currency.trim()) { setFormError(t('configGenerale.validation.currencyRequired')); return; }
    // Only the sub-classification matching the chosen category is kept
    const instrument_type = form.category === 'Actif' ? (form.instrument_type || null) : null;
    const fee_type = form.category === 'Frais' ? (form.fee_type || null) : null;
    try {
      if (modalMode === 'add') {
        await createProduct({ ...form, instrument_type, fee_type, ticker: form.ticker.trim().toUpperCase(), name: form.name.trim(), currency: form.currency.trim().toUpperCase() });
      } else {
        /* v8 ignore next -- @preserve */
        if (editingProduct) {
          await updateProduct(editingProduct.ticker, { name: form.name.trim(), category: form.category, instrument_type, fee_type, currency: form.currency.trim().toUpperCase() });
        }
      }
      closeModal(); refetch();
    } catch (e) {
      setFormError(extractApiErrorMessage(e, t('error.saveError')));
    }
  };

  const toggleTtfEligible = async (p: Product) => {
    setTtfError('');
    try {
      await updateProduct(p.ticker, { is_ttf_eligible: !p.is_ttf_eligible });
    } catch (e) {
      setTtfError(extractApiErrorMessage(e, t('error.saveError')));
    }
  };

  const handleDelete = (p: Product) => {
    setDeleteError(null);
    setProductDeleteTarget(p);
  };

  const handleConfirmDeleteProduct = async () => {
    /* v8 ignore next -- @preserve */
    if (!productDeleteTarget) return;
    setIsDeletingProduct(true);
    try {
      await deleteProduct(productDeleteTarget.ticker);
      refetch();
      setProductDeleteTarget(null);
    } catch (e) {
      setDeleteError({ ticker: productDeleteTarget.ticker, message: extractApiErrorMessage(e, t('error.deleteError')) });
    } finally { setIsDeletingProduct(false); }
  };

  const ind = (col: ProductSortCol) => sortCol === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ' ⇅';

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <span style={{ fontSize: '0.85rem', color: '#6A6E73' }}>{t('configGenerale.productCount', { count: products.length })}</span>
        <Button variant="primary" icon={<PlusCircleIcon />} size="sm" onClick={openAdd}>{t('configGenerale.newProduct')}</Button>
      </div>
      {ttfError && <Alert variant="danger" isInline title={t('error.saveFailed')} style={{ marginBottom: '0.75rem' }}>{ttfError}</Alert>}
      {deleteError && <Alert variant="danger" isInline title={t('error.deleteFailed')} style={{ marginBottom: '0.75rem' }}>{deleteError.message}</Alert>}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ background: '#f5f5f5' }}>
              <th style={thSt} onClick={() => toggleSort('ticker')}>{t('configGenerale.fields.ticker')}{ind('ticker')}</th>
              <th style={thSt} onClick={() => toggleSort('name')}>{t('configGenerale.fields.name')}{ind('name')}</th>
              <th style={thSt} onClick={() => toggleSort('category')}>{t('configGenerale.fields.category')}{ind('category')}</th>
              <th style={plainThSt}>{t('configGenerale.fields.type')}</th>
              <th style={thSt} onClick={() => toggleSort('currency')}>{t('configGenerale.fields.currency')}{ind('currency')}</th>
              <th style={{ ...plainThSt, textAlign: 'center' }}>
                <span title={t('configGenerale.ttfHelp')}>{t('configGenerale.ttf')} ℹ️</span>
              </th>
              <th style={plainThSt}>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {sortedProducts.map(p => (
              <tr key={p.ticker}>
                <td style={{ ...tdSt, fontFamily: 'monospace', fontWeight: 600 }}>
                  <TickerLink ticker={p.ticker} instrumentType={p.instrument_type} onClick={setCompositionTicker} />
                </td>
                <td style={tdSt}>{p.name}</td>
                <td style={tdSt}><span style={{ padding: '2px 8px', borderRadius: 12, fontSize: '0.78rem', background: '#f0f0f0', border: '1px solid #ddd' }}>{valueLabel(t, 'category', p.category)}</span></td>
                <td style={tdSt}>{p.instrument_type ? valueLabel(t, 'instrumentType', p.instrument_type) : p.fee_type ? valueLabel(t, 'feeType', p.fee_type) : '—'}</td>
                <td style={tdSt}>{p.currency}</td>
                <td style={{ ...tdSt, textAlign: 'center' }}>
                  <input type="checkbox" aria-label={t('configGenerale.ttfEligible', { ticker: p.ticker })} checked={p.is_ttf_eligible}
                    onChange={() => toggleTtfEligible(p)}
                    style={{ width: 16, height: 16, cursor: 'pointer' }} />
                </td>
                <td style={{ ...tdSt, whiteSpace: 'nowrap' }}>
                  <button aria-label={`${t('common.edit')} ${p.ticker}`} style={btnSm({ marginRight: 4, background: '#f5f5f5', border: '1px solid #ccc' })} onClick={() => openEdit(p)}><PencilAltIcon /></button>
                  <button aria-label={`${t('common.delete')} ${p.ticker}`} style={btnSm({ background: '#FAEAE8', border: '1px solid #C9190B', color: '#C9190B' })} onClick={() => handleDelete(p)}><TrashIcon /></button>
                </td>
              </tr>
            ))}
            {products.length === 0 && <tr><td colSpan={7} style={{ ...tdSt, color: '#6A6E73', textAlign: 'center' }}>{t('configGenerale.noProducts')}</td></tr>}
          </tbody>
        </table>
      </div>
      <ProductFormModal
        mode={modalMode}
        editingTicker={editingProduct?.ticker}
        form={form}
        setForm={setForm}
        formError={formError}
        onSave={handleSave}
        onClose={closeModal}
      />

      <ConfirmModal
        isOpen={!!productDeleteTarget}
        title={t('common.confirmDeleteTitle')}
        message={productDeleteTarget
          ? t('configGenerale.deleteProductConfirm', { name: `${productDeleteTarget.ticker} — ${productDeleteTarget.name}` })
          : ''}
        isLoading={isDeletingProduct}
        onConfirm={handleConfirmDeleteProduct}
        onCancel={() => setProductDeleteTarget(null)}
      />

      <EtfCompositionModal ticker={compositionTicker} onClose={() => setCompositionTicker(null)} />
    </div>
  );
}
