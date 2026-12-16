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

const BADGE_STYLE: React.CSSProperties = {
  marginLeft: '0.5rem',
  borderRadius: 4,
  padding: '2px 6px',
  fontSize: '0.75rem',
  fontWeight: 600,
};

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

  const rowStyle: React.CSSProperties = expired
    ? { backgroundColor: '#f5f5f5', color: '#888' }
    : expiring
    ? { backgroundColor: '#fffde7' }
    : {};

  const cellStyle: React.CSSProperties = expired ? { color: '#aaa' } : {};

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
    setEditing(true);
  }

  function saveEdit() {
    const newAmount = -Math.abs(editValue);
    if (newAmount !== entry.amount_eur) {
      updateMutation.mutate({ id: entry.id, portfolio_id: portfolioId, amount_eur: newAmount });
    }
    setEditing(false);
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
            style={{ ...BADGE_STYLE, background: '#0066CC', color: 'white' }}
          >
            {t('taxation.currentYearBadge')}
          </span>
        )}
        {expiring && (
          <span
            data-testid="expiry-warning"
            style={{ ...BADGE_STYLE, background: '#ffc107', color: '#333' }}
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
            style={{ width: '120px', padding: '4px 6px', border: '1px solid #0066CC', borderRadius: 4, fontSize: '0.9rem' }}
          />
        ) : (
          <span
            data-testid="amount-display"
            onClick={expired ? undefined : startEdit}
            title={expired ? undefined : t('taxation.clickToEdit')}
            style={{ cursor: expired ? 'default' : 'pointer', borderBottom: expired ? undefined : '1px dashed #aaa' }}
          >
            {displayAmount}
          </span>
        )}
      </Td>

      {/* Reste à imputer */}
      <Td style={cellStyle}>
        {expired ? (
          <em style={{ color: '#aaa' }}>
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
            style={{ marginRight: '0.25rem' }}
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
