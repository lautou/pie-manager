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
import { availablePoolProducts } from './admin.utils';
import { usePoolForm } from './usePoolForm';
import PoolsTable from './PoolsTable';
import PoolForm from './PoolForm';
import PoolTickersPanel from './PoolTickersPanel';

/** The portfolio's pools: list, create/edit/delete, and the tickers assigned to each. */
export default function PoolManager({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  // Each change refreshes every screen showing pool figures (dashboard, holdings, allocation).
  const deletePool = useDeletePool();
  const addTickerToPool = useAddTickerToPool();
  const removeTickerFromPool = useRemoveTickerFromPool();
  const { data: pools = [], refetch: refetchPools } = usePools(portfolioId);
  const { data: products = [] } = useProducts();
  const [selectedPool, setSelectedPool] = useState<Pool | null>(null);
  const { data: poolProducts = [], refetch: refetchProducts } = usePoolProducts(selectedPool?.id ?? null);

  const form = usePoolForm(portfolioId, refetchPools);

  // Ticker search
  const [tickerSearch, setTickerSearch] = useState('');
  const [poolDeleteTarget, setPoolDeleteTarget] = useState<Pool | null>(null);
  const [isDeletingPool, setIsDeletingPool] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleConfirmDeletePool = async () => {
    // The confirm modal is only open (and its button only clickable) while poolDeleteTarget is set.
    const target = poolDeleteTarget!;
    setIsDeletingPool(true);
    try {
      await deletePool(target.id);
      if (selectedPool?.id === target.id) setSelectedPool(null);
      refetchPools();
      setPoolDeleteTarget(null);
      setActionError(null);
    } catch (e) { setActionError(extractApiErrorMessage(e, t('error.deleteFailed'))); }
    finally { setIsDeletingPool(false); }
  };

  // The add/remove ticker controls only render inside the panel shown while selectedPool is set.
  const handleAddTicker = async (ticker: string) => {
    try {
      await addTickerToPool(selectedPool!.id, ticker);
      refetchProducts();
      setTickerSearch(''); setActionError(null);
    }
    catch (e) { setActionError(extractApiErrorMessage(e, t('error.saveFailed'))); }
  };

  const handleRemoveTicker = async (ticker: string) => {
    try {
      await removeTickerFromPool(selectedPool!.id, ticker);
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
        selectedPoolId={selectedPool?.id}
        onRowClick={(p) => setSelectedPool(selectedPool?.id === p.id ? null : p)}
        onEdit={form.openEdit}
        onDelete={setPoolDeleteTarget}
      />

      {/* Inline pool form */}
      {form.editingPool && <PoolForm editingPool={form.editingPool} form={form} />}

      {/* Pool tickers panel */}
      {selectedPool && (
        <PoolTickersPanel
          pool={selectedPool}
          poolProducts={poolProducts}
          availableProducts={availablePoolProducts(products, poolProducts, tickerSearch)}
          tickerSearch={tickerSearch}
          onSearchChange={setTickerSearch}
          onAdd={handleAddTicker}
          onRemove={handleRemoveTicker}
          onClose={() => setSelectedPool(null)}
        />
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
