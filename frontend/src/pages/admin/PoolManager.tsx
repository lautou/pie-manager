// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@patternfly/react-core';
import { PlusCircleIcon } from '@patternfly/react-icons';
import { usePools, useProducts, useDeletePool } from '../../api/queries';
import type { Pool } from '../../types';
import ConfirmModal from '../../components/ConfirmModal';
import { extractApiErrorMessage } from '../../utils/errors';
import { usePoolForm } from './usePoolForm';
import { usePoolTickers } from './usePoolTickers';
import PoolsTable from './PoolsTable';
import PoolModal from './PoolModal';
import PoolTickersPanel from './PoolTickersPanel';

/**
 * The portfolio's pools: list, create/delete, and an edit popup (✏️ or a click on the row) holding
 * both the pool's settings and its products.
 */
export default function PoolManager({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  // Deleting a pool refreshes every screen showing pool figures (dashboard, holdings, allocation).
  const deletePool = useDeletePool();
  const { data: pools = [], refetch: refetchPools } = usePools(portfolioId);
  const { data: products = [] } = useProducts();

  const form = usePoolForm(portfolioId, refetchPools);
  // The products of the pool being edited; none while creating one (id 0, not saved yet).
  const editedPoolId = form.editingPool && form.editingPool.id !== 0 ? form.editingPool.id : null;
  const tickers = usePoolTickers(editedPoolId);

  const [poolDeleteTarget, setPoolDeleteTarget] = useState<Pool | null>(null);
  const [isDeletingPool, setIsDeletingPool] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirmDeletePool = async () => {
    // The confirm modal is only open (and its button only clickable) while poolDeleteTarget is set.
    const target = poolDeleteTarget!;
    setIsDeletingPool(true);
    try {
      await deletePool(target.id);
      refetchPools();
      setPoolDeleteTarget(null);
      setDeleteError(null);
    } catch (e) { setDeleteError(extractApiErrorMessage(e, t('error.deleteFailed'))); }
    finally { setIsDeletingPool(false); }
  };

  return (
    <div>
      {deleteError && (
        <Alert variant="danger" isInline title={deleteError} className="adm-alert-below" />
      )}

      {/* Pool list */}
      <div className="adm-toolbar">
        <span className="adm-count">{pools.length} pool(s)</span>
        <Button variant="primary" icon={<PlusCircleIcon />} size="sm" onClick={form.openNew}>{t('pools.newPool')}</Button>
      </div>

      <PoolsTable pools={pools} onEdit={form.openEdit} onDelete={setPoolDeleteTarget} />

      {/* Pool popup, with the products of a saved pool */}
      <PoolModal form={form}>
        {form.editingPool && (
          <PoolTickersPanel
            key={form.editingPool.id}
            pool={form.editingPool}
            poolProducts={tickers.poolProducts}
            products={products}
            onAdd={tickers.add}
            onRemove={tickers.remove}
          />
        )}
      </PoolModal>

      <ConfirmModal
        isOpen={!!poolDeleteTarget}
        title={t('common.confirmDeleteTitle')}
        message={poolDeleteTarget ? t('pools.deleteConfirm', { name: poolDeleteTarget.name }) : ''}
        isLoading={isDeletingPool}
        onConfirm={handleConfirmDeletePool}
        onCancel={() => setPoolDeleteTarget(null)}
      />
    </div>
  );
}
