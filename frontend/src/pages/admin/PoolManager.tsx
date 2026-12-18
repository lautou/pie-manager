// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@patternfly/react-core';
import { PlusCircleIcon } from '@patternfly/react-icons';
import {
  usePools, usePoolProducts, useProducts,
  useDeletePool, useAddTickerToPool, useRemoveTickerFromPool,
} from '../../api/queries';
import type { Pool } from '../../types';
import ConfirmModal from '../../components/ConfirmModal';
import { extractApiErrorMessage } from '../../utils/errors';
import { usePoolForm } from './usePoolForm';
import PoolsTable from './PoolsTable';
import PoolForm from './PoolForm';
import PoolTickersPanel from './PoolTickersPanel';

/**
 * The portfolio's pools: list, create/delete, and an edit form (✏️ or a click on the row) holding
 * both the pool's settings and its products.
 */
export default function PoolManager({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  // Each change refreshes every screen showing pool figures (dashboard, holdings, allocation),
  // the pools list's product counts included.
  const deletePool = useDeletePool();
  const addTickerToPool = useAddTickerToPool();
  const removeTickerFromPool = useRemoveTickerFromPool();
  const { data: pools = [], refetch: refetchPools } = usePools(portfolioId);
  const { data: products = [] } = useProducts();

  const form = usePoolForm(portfolioId, refetchPools);
  // The products of the pool being edited; none while creating one (id 0, not saved yet).
  const editedPoolId = form.editingPool && form.editingPool.id !== 0 ? form.editingPool.id : null;
  const { data: poolProducts = [], refetch: refetchProducts } = usePoolProducts(editedPoolId);

  const [poolDeleteTarget, setPoolDeleteTarget] = useState<Pool | null>(null);
  const [isDeletingPool, setIsDeletingPool] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleConfirmDeletePool = async () => {
    // The confirm modal is only open (and its button only clickable) while poolDeleteTarget is set.
    const target = poolDeleteTarget!;
    setIsDeletingPool(true);
    try {
      await deletePool(target.id);
      if (editedPoolId === target.id) form.cancel();
      refetchPools();
      setPoolDeleteTarget(null);
      setActionError(null);
    } catch (e) { setActionError(extractApiErrorMessage(e, t('error.deleteFailed'))); }
    finally { setIsDeletingPool(false); }
  };

  // The add/remove ticker controls only render inside the panel shown while editedPoolId is set.
  const handleAddTicker = async (ticker: string) => {
    try {
      await addTickerToPool(editedPoolId!, ticker);
      refetchProducts();
      setActionError(null);
      return true;
    }
    catch (e) { setActionError(extractApiErrorMessage(e, t('error.saveFailed'))); return false; }
  };

  const handleRemoveTicker = async (ticker: string) => {
    try {
      await removeTickerFromPool(editedPoolId!, ticker);
      refetchProducts();
      setActionError(null);
    }
    catch (e) { setActionError(extractApiErrorMessage(e, t('error.saveFailed'))); }
  };

  return (
    <div>
      {actionError && (
        <Alert variant="danger" isInline title={actionError} className="adm-alert-below" />
      )}

      {/* Pool list */}
      <div className="adm-toolbar">
        <span className="adm-count">{pools.length} pool(s)</span>
        <Button variant="primary" icon={<PlusCircleIcon />} size="sm" onClick={form.openNew}>{t('pools.newPool')}</Button>
      </div>

      <PoolsTable
        pools={pools}
        selectedPoolId={editedPoolId ?? undefined}
        onEdit={form.openEdit}
        onDelete={setPoolDeleteTarget}
      />

      {/* Inline pool form, with the products of a saved pool */}
      {form.editingPool && (
        <PoolForm editingPool={form.editingPool} form={form}>
          <PoolTickersPanel
            key={form.editingPool.id}
            pool={form.editingPool}
            poolProducts={poolProducts}
            products={products}
            onAdd={handleAddTicker}
            onRemove={handleRemoveTicker}
          />
        </PoolForm>
      )}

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
