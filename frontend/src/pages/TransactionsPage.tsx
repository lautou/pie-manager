// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, PageSection, Pagination, Spinner, Title } from '@patternfly/react-core';
import {
  useTransactions,
  useLinkedFees,
  useBrokers,
  useProducts,
  useDeleteTransaction,
} from '../api/queries';
import type { Transaction } from '../types';
import ConfirmModal from '../components/ConfirmModal';
import EtfCompositionModal from '../components/EtfCompositionModal';
import TransactionModal from './transactions/TransactionModal';
import TransactionsTable from './transactions/TransactionsTable';
import TransactionsToolbar, { type TransactionFilters } from './transactions/TransactionsToolbar';
import CurrencyLegend from './transactions/CurrencyLegend';

const NO_FILTERS: TransactionFilters = { dateFrom: '', dateTo: '', ticker: '', accountId: '', currency: '' };

export default function TransactionsPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();

  // Filter state
  const [filters, setFilters] = useState<TransactionFilters>(NO_FILTERS);

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDevise, setShowDevise] = useState(true);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [compositionTicker, setCompositionTicker] = useState<string | null>(null);

  const { data: transactions = [], isLoading, isError } = useTransactions(portfolioId!, {
    date_from: filters.dateFrom || undefined,
    date_to: filters.dateTo || undefined,
    ticker: filters.ticker || undefined,
    account_id: filters.accountId ? Number(filters.accountId) : undefined,
    currency: filters.currency || undefined,
  });

  const linkedFeesQuery = useLinkedFees(portfolioId, editingTx?.id);

  const { data: accounts = [] } = useBrokers(portfolioId!);
  const { data: allProducts = [] } = useProducts();
  const deleteMutation = useDeleteTransaction();

  // Account lookup map
  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );

  // Ticker → product map, for the tooltip's product name and the composition click affordance
  const productByTicker = useMemo(
    () => new Map(allProducts.map((p) => [p.ticker, p])),
    [allProducts]
  );

  // Currencies available for the current result set (already filtered server-side by account)
  const availableCurrencies = useMemo(
    () => [...new Set(transactions.map((tx) => tx.currency))].sort(),
    [transactions]
  );

  // Pagination slice
  const totalItems = transactions.length;
  const paginated = useMemo(
    () => transactions.slice((page - 1) * pageSize, page * pageSize),
    [transactions, page, pageSize]
  );

  const handleAddClick = () => {
    setEditingTx(null);
    setIsModalOpen(true);
  };

  const handleEditClick = (tx: Transaction) => {
    setEditingTx(tx);
    setIsModalOpen(true);
  };

  const handleConfirmDelete = async () => {
    // The confirm modal is only open (and its button only clickable) while deleteTarget is set.
    await deleteMutation.mutateAsync({ id: deleteTarget!.id, portfolio_id: Number(portfolioId) });
    setDeleteTarget(null);
  };

  const handleModalClose = () => {
    setIsModalOpen(false);
    setEditingTx(null);
  };

  const handleFiltersChange = (patch: Partial<TransactionFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
  };

  return (
    <PageSection hasBodyWrapper={false}>
      <Title headingLevel="h1" size="xl" style={{ marginBottom: '1rem' }}>
        {t('transactions.title')}
      </Title>

      <TransactionsToolbar
        filters={filters}
        onFiltersChange={handleFiltersChange}
        accounts={accounts}
        availableCurrencies={availableCurrencies}
        showDevise={showDevise}
        onShowDeviseChange={setShowDevise}
        onAdd={handleAddClick}
      />

      {/* Loading */}
      {isLoading && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: '2rem' }}>
          <Spinner size="xl" />
        </div>
      )}

      {/* Error */}
      {isError && (
        <Alert
          variant="danger"
          title={t('error.loadingTransactions')}
          isInline
          style={{ marginTop: '1rem' }}
        />
      )}

      {!isLoading && !isError && (
        <>
          <CurrencyLegend currencies={availableCurrencies} />

          <TransactionsTable
            transactions={transactions}
            rows={paginated}
            showDevise={showDevise}
            accountMap={accountMap}
            productByTicker={productByTicker}
            onEdit={handleEditClick}
            onDelete={setDeleteTarget}
            onTickerClick={setCompositionTicker}
          />

          <Pagination
            itemCount={totalItems}
            perPage={pageSize}
            page={page}
            onSetPage={(_e, p) => setPage(p)}
            onPerPageSelect={(_e, ps) => { setPageSize(ps); setPage(1); }}
            perPageOptions={[
              { title: '10', value: 10 },
              { title: '20', value: 20 },
              { title: '50', value: 50 },
              { title: '100', value: 100 },
              { title: '200', value: 200 },
            ]}
            variant="bottom"
          />
        </>
      )}

      {/* Modal */}
      {/* An edit form waits for the transaction's own fees before it builds its fee lines */}
      {isModalOpen && (!editingTx || !linkedFeesQuery.isPending) && (
        <TransactionModal
          isOpen={isModalOpen}
          portfolioId={portfolioId!}
          editingTx={editingTx}
          linkedFees={editingTx ? linkedFeesQuery.data : []}
          onClose={handleModalClose}
        />
      )}

      <ConfirmModal
        isOpen={!!deleteTarget}
        title={t('common.confirmDeleteTitle')}
        message={t('transactions.deleteConfirm')}
        isLoading={deleteMutation.isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <EtfCompositionModal ticker={compositionTicker} onClose={() => setCompositionTicker(null)} />
    </PageSection>
  );
}
