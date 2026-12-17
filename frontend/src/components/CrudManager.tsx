// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Button,
  Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant,
} from '@patternfly/react-core';
import { PencilAltIcon, PlusCircleIcon, TrashIcon } from '@patternfly/react-icons';
import ConfirmModal from './ConfirmModal';
import { extractApiErrorMessage } from '../utils/errors';
import '../pages/globalConfig/globalConfig.css';

export interface CrudFieldDef<T> {
  key: keyof T & string;
  label: string;
  placeholder: string;
  monospace?: boolean;
  transform?: (raw: string) => string;
  validationMessage: string;
}

interface CrudManagerProps<T extends { code: string; label: string }> {
  items: T[];
  emptyForm: T;
  codeLabel: string;
  codePlaceholder: string;
  codeValidationMessage: string;
  /** All non-code fields, in table-column order. */
  fields: CrudFieldDef<T>[];
  /** Field-key order for the add/edit modal, if different from `fields`' table order. */
  modalOrder?: string[];
  /** Field-key order `handleSave` validates in, if different from `fields`' table order. */
  validationOrder?: string[];
  /** Disambiguates aria-labels from other CRUD managers sharing this page whose codes can
   * overlap (e.g. "fr" exists in both macro_regions and country_perf_configs) — '' for the
   * one manager that owns the bare "{action} {code}" label. */
  ariaNoun: string;
  countLabel: string;
  newLabel: string;
  editLabel: string;
  emptyLabel: string;
  deleteConfirmMessage: (item: T) => string;
  onCreate: (body: T) => Promise<T>;
  onUpdate: (code: string, body: Omit<T, 'code'>) => Promise<T>;
  onDelete: (code: string) => Promise<void>;
  onMutated: () => void;
}

/**
 * Generic code-keyed CRUD table + add/edit modal + delete confirmation, shared by every
 * "{code, label, ...tickers}" universe manager on the Configuration générale page
 * (regions, country/sector-performance universes, equity-premium countries) — these were
 * hand-copied from each other across several features before being collapsed into this one
 * parameterized implementation. `modalOrder`/`validationOrder` exist because the 4 original
 * components didn't all display and validate fields in the same order as their table columns
 * (a pre-existing inconsistency, preserved here rather than silently "fixed" by this refactor).
 */
export default function CrudManager<T extends { code: string; label: string }>({
  items, emptyForm, codeLabel, codePlaceholder, codeValidationMessage, fields,
  modalOrder, validationOrder, ariaNoun, countLabel, newLabel, editLabel, emptyLabel,
  deleteConfirmMessage, onCreate, onUpdate, onDelete, onMutated,
}: CrudManagerProps<T>) {
  const { t } = useTranslation();
  const [modalMode, setModalMode] = useState<'add' | 'edit' | null>(null);
  const [editingItem, setEditingItem] = useState<T | null>(null);
  const [form, setForm] = useState<T>(emptyForm);
  const [formError, setFormError] = useState('');
  const [deleteError, setDeleteError] = useState<{ code: string; message: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<T | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fieldByKey = new Map(fields.map((f) => [f.key, f] as const));
  const resolveOrder = (order: string[] | undefined) =>
    (order ?? fields.map((f) => f.key)).map((k) => fieldByKey.get(k as keyof T & string)!);
  const modalFields = resolveOrder(modalOrder);
  const validationFields = resolveOrder(validationOrder);

  const setFieldValue = (key: keyof T & string, value: string) =>
    setForm((f) => ({ ...f, [key]: value }) as T);

  const openAdd = () => { setForm(emptyForm); setFormError(''); setEditingItem(null); setModalMode('add'); };
  const openEdit = (item: T) => { setForm(item); setFormError(''); setEditingItem(item); setModalMode('edit'); };
  const closeModal = () => { setModalMode(null); setEditingItem(null); setFormError(''); };

  const handleSave = async () => {
    if (!form.code.trim()) { setFormError(codeValidationMessage); return; }
    for (const field of validationFields) {
      if (!(form[field.key] as unknown as string).trim()) { setFormError(field.validationMessage); return; }
    }
    const buildValue = (field: CrudFieldDef<T>) => {
      const trimmed = (form[field.key] as unknown as string).trim();
      return field.transform ? field.transform(trimmed) : trimmed;
    };
    // Every non-code key of T is one of `fields` (all string-valued), so this record holds
    // exactly T's non-code properties; the casts below assert that at the API boundary.
    const fieldValues: Record<string, string> = Object.fromEntries(
      fields.map((field) => [field.key, buildValue(field)]),
    );
    try {
      if (modalMode === 'add') {
        await onCreate({ code: form.code.trim().toLowerCase(), ...fieldValues } as unknown as T);
      } else {
        // Edit mode: openEdit always sets editingItem together with modalMode.
        await onUpdate(editingItem!.code, fieldValues as unknown as Omit<T, 'code'>);
      }
      closeModal(); onMutated();
    } catch (e) {
      setFormError(extractApiErrorMessage(e, t('error.saveError')));
    }
  };

  const handleDelete = (item: T) => { setDeleteError(null); setDeleteTarget(item); };

  const handleConfirmDelete = async () => {
    // The confirm modal is only open (and its button only clickable) while deleteTarget is set.
    const target = deleteTarget!;
    setIsDeleting(true);
    try {
      await onDelete(target.code);
      onMutated();
      setDeleteTarget(null);
    } catch (e) {
      setDeleteError({ code: target.code, message: extractApiErrorMessage(e, t('error.deleteError')) });
    } finally { setIsDeleting(false); }
  };

  const editAriaLabel = (action: string, code: string) => ariaNoun ? `${action} ${ariaNoun} ${code}` : `${action} ${code}`;

  return (
    <div>
      <div className="gc-toolbar">
        <span className="gc-count">{countLabel}</span>
        <Button variant="primary" icon={<PlusCircleIcon />} size="sm" onClick={openAdd}>{newLabel}</Button>
      </div>
      {deleteError && <Alert variant="danger" isInline title={t('error.deleteFailed')} className="gc-alert-below">{deleteError.message}</Alert>}
      <div className="gc-scroll-x">
        <table className="gc-table">
          <thead>
            <tr className="gc-thead-row">
              <th className="gc-th">{codeLabel}</th>
              {fields.map((f) => <th key={f.key} className="gc-th">{f.label}</th>)}
              <th className="gc-th">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.code}>
                <td className="gc-td gc-td-code">{item.code}</td>
                {fields.map((f) => (
                  <td key={f.key} className={f.monospace ? 'gc-td gc-td-mono' : 'gc-td'}>
                    {item[f.key] as unknown as string}
                  </td>
                ))}
                <td className="gc-td gc-td-nowrap">
                  <button aria-label={editAriaLabel(t('common.edit'), item.code)} className="gc-icon-btn gc-icon-btn-edit" onClick={() => openEdit(item)}><PencilAltIcon /></button>
                  <button aria-label={editAriaLabel(t('common.delete'), item.code)} className="gc-icon-btn gc-icon-btn-delete" onClick={() => handleDelete(item)}><TrashIcon /></button>
                </td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={fields.length + 2} className="gc-td gc-td-empty">{emptyLabel}</td></tr>}
          </tbody>
        </table>
      </div>
      <Modal variant={ModalVariant.medium} isOpen={modalMode !== null} onClose={closeModal}>
        <ModalHeader title={modalMode === 'add' ? newLabel : `${editLabel} — ${editingItem?.code}`} />
        <ModalBody>
          <div className="gc-form-stack">
            <div>
              <label className="gc-label">{codeLabel} {modalMode === 'add' && <span className="gc-required">*</span>}</label>
              {modalMode === 'add' ? (
                <input aria-label={codeLabel} value={form.code} onChange={(e) => setFieldValue('code', e.target.value.toLowerCase())} placeholder={codePlaceholder} className="gc-input gc-input-full" />
              ) : (
                <input aria-label={codeLabel} value={form.code} disabled className="gc-input gc-input-full gc-input-readonly" />
              )}
            </div>
            {modalFields.map((f) => (
              <div key={f.key}>
                <label className="gc-label">{f.label} <span className="gc-required">*</span></label>
                <input
                  aria-label={f.label}
                  value={form[f.key] as unknown as string}
                  onChange={(e) => setFieldValue(f.key, f.transform ? f.transform(e.target.value) : e.target.value)}
                  placeholder={f.placeholder}
                  className="gc-input gc-input-full"
                />
              </div>
            ))}
            {formError && <div className="gc-form-error">{formError}</div>}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button key="save" variant="primary" onClick={handleSave}>{t('common.save')}</Button>
          <Button key="cancel" variant="link" onClick={closeModal}>{t('common.cancel')}</Button>
        </ModalFooter>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        title={t('common.confirmDeleteTitle')}
        message={deleteTarget ? deleteConfirmMessage(deleteTarget) : ''}
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
