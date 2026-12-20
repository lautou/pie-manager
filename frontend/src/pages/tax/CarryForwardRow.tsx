// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import { Tr, Td } from '@patternfly/react-table';
import { PencilAltIcon, TrashIcon } from '@patternfly/react-icons';
import { useState } from 'react';
import { useUpdateCarryForward, useDeleteCarryForward } from '../../api/queries';
import { formatEUR } from '../../utils/format';
import { parseNumericInput } from '../../utils/numericInput';
import { extractApiErrorMessage } from '../../utils/errors';
import ConfirmModal from '../../components/ConfirmModal';
import type { FiscalCarryForward } from '../../types';
import { currentYear, isCurrent, isExpired, isExpiring } from './tax.utils';
import { ui } from '../../theme/uiColors';
import './tax.css';

/** One recorded carry-forward year, with inline amount editing and deletion. */
export default function CarryForwardRow({
  entry,
  portfolioId,
}: {
  entry: FiscalCarryForward;
  portfolioId: number;
}) {
  const { t } = useTranslation();
  const expired = isExpired(entry.tax_year);
  const expiring = isExpiring(entry.tax_year);
  const current = isCurrent(entry.tax_year);
  const updateMutation = useUpdateCarryForward();
  const deleteMutation = useDeleteCarryForward();

  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(Math.abs(entry.amount_eur));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const rowStyle: React.CSSProperties = expired
    ? { backgroundColor: ui.background.secondary, color: ui.text.subtle }
    : expiring
    ? { backgroundColor: ui.background.warning }
    : {};

  const cellStyle: React.CSSProperties = expired ? { color: ui.text.subtle } : {};

  async function confirmDelete() {
    setDeleteError(null);
    try {
      await deleteMutation.mutateAsync({ id: entry.id, portfolio_id: portfolioId });
      setConfirmingDelete(false);
    } catch (err) {
      setDeleteError(extractApiErrorMessage(err, t('error.deleteFailed')));
    }
  }

  function cancelDelete() {
    setConfirmingDelete(false);
    setDeleteError(null);
  }

  function startEdit() {
    setEditValue(Math.abs(entry.amount_eur));
    setEditError(null);
    setEditing(true);
  }

  async function saveEdit() {
    const newAmount = -Math.abs(editValue);
    setEditing(false);
    if (newAmount === entry.amount_eur) return;
    try {
      await updateMutation.mutateAsync({ id: entry.id, portfolio_id: portfolioId, amount_eur: newAmount });
    } catch (err) {
      setEditError(extractApiErrorMessage(err, t('error.saveFailed')));
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') saveEdit();
    if (e.key === 'Escape') setEditing(false);
  }

  const displayAmount = formatEUR(entry.amount_eur);

  return (
    <Tr style={rowStyle}>
      {/* Année */}
      <Td style={cellStyle}>
        {entry.tax_year}
        {current && (
          <span
            data-testid="current-year-badge"
            className="tax-badge tax-badge--current"
          >
            {t('taxation.currentYearBadge')}
          </span>
        )}
        {expiring && (
          <span
            data-testid="expiry-warning"
            className="tax-badge tax-badge--expiring"
          >
            {t('taxation.expiringBadge', { year: currentYear() })}
          </span>
        )}
      </Td>

      {/* Montant MV — éditable inline */}
      <Td style={cellStyle}>
        {editing ? (
          <input
            type="number"
            min={0}
            step={0.01}
            value={editValue}
            autoFocus
            onFocus={(e) => e.target.select()}
            onChange={(e) => setEditValue(Math.abs(parseNumericInput(e.target.value)))}
            onBlur={saveEdit}
            onKeyDown={handleKeyDown}
            className="tax-amount-input"
          />
        ) : (
          <span
            data-testid="amount-display"
            onClick={expired ? undefined : startEdit}
            title={expired ? undefined : t('taxation.clickToEdit')}
            style={{ cursor: expired ? 'default' : 'pointer', borderBottom: expired ? undefined : `1px dashed ${ui.border.strong}` }}
          >
            {displayAmount}
          </span>
        )}
        {editError && <div className="cmn-confirm-error">{editError}</div>}
      </Td>

      {/* Reste à imputer */}
      <Td style={cellStyle}>
        {expired ? (
          <em className="tax-subtle">
            {t('taxation.expiredNote')}
          </em>
        ) : (
          displayAmount
        )}
      </Td>

      {/* Actions */}
      <Td>
        {!expired && (
          <Button icon={<PencilAltIcon />}
            variant="plain"
            aria-label={t('common.edit')}
            onClick={startEdit}
            isDisabled={updateMutation.isPending}
            className="tax-edit-button"
           />
        )}
        <Button icon={<TrashIcon />}
          variant="plain"
          aria-label={t('common.delete')}
          onClick={() => setConfirmingDelete(true)}
          isDisabled={deleteMutation.isPending}
         />
        <ConfirmModal
          isOpen={confirmingDelete}
          title={t('common.confirmDeleteTitle')}
          message={t('taxation.deleteConfirm', { year: entry.tax_year })}
          isLoading={deleteMutation.isPending}
          error={deleteError}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        />
      </Td>
    </Tr>
  );
}
