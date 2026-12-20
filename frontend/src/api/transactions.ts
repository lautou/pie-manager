// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidatePortfolioQueries } from './invalidation';
import type { Transaction } from '../types';
import type { CodedDetail } from '../utils/errors';

export interface TransactionFilters {
  date_from?: string;
  date_to?: string;
  ticker?: string;
  currency?: string;
  account_id?: number;
  skip?: number;
  limit?: number;
}

export function useTransactions(
  userId: number | string | undefined,
  filters?: TransactionFilters,
  options?: { enabled?: boolean },
) {
  return useQuery<Transaction[]>({
    queryKey: qk.transactionList(userId, filters),
    queryFn: async () =>
      (await apiClient.get<Transaction[]>('/api/transactions/', {
        params: { portfolio_id: userId, ...filters },
      })).data,
    enabled: !!userId && (options?.enabled ?? true),
  });
}

// The fees linked to one transaction, fetched on their own: the page's list is filtered by
// ticker/currency, so it can miss them, and an edit form built from a partial list would send
// fewer fee lines than exist and delete the others. Never cached once the form closes, so a
// reopened form always starts from the fees as they are now.
export function useLinkedFees(portfolioId: number | string | undefined, transactionId: number | undefined) {
  return useQuery<Transaction[]>({
    queryKey: qk.linkedFees(portfolioId, transactionId),
    queryFn: async () =>
      (await apiClient.get<Transaction[]>('/api/transactions/', {
        params: { portfolio_id: portfolioId, linked_transaction_id: transactionId },
      })).data,
    enabled: !!portfolioId && transactionId !== undefined,
    staleTime: 0,
    gcTime: 0,
  });
}

export interface ExecutionItem {
  date: string;
  quantity: number;
  unit_price: number;
  exchange_rate?: number;
}

export interface FeeLinePayload {
  ticker: string;
  amount: number;
}

export interface TransactionPayload {
  portfolio_id: number;
  account_id: number;
  date: string;
  type: string;
  ticker: string;
  currency: string;
  exchange_rate: number;
  quantity: number;
  unit_price: number;
  balance_currency?: number;
  balance_eur?: number;
  operation?: string;
  // Linked fee lines, each in its fee product's own currency (EUR or the transaction's
  // currency). On update, omitting the field leaves existing linked fees untouched.
  fees?: FeeLinePayload[];
  additional_executions?: ExecutionItem[];
}

export function useCreateTransaction() {
  const qc = useQueryClient();
  return useMutation<Transaction, Error, TransactionPayload>({
    mutationFn: async (body) => (await apiClient.post<Transaction>('/api/transactions/', body)).data,
    onSuccess: (data) => invalidatePortfolioQueries(qc, data.portfolio_id),
  });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation<Transaction, Error, { id: number } & Partial<TransactionPayload>>({
    mutationFn: async ({ id, ...body }) =>
      (await apiClient.put<Transaction>(`/api/transactions/${id}`, body)).data,
    onSuccess: (data) => invalidatePortfolioQueries(qc, data.portfolio_id),
  });
}

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation<void, Error, { id: number; portfolio_id: number }>({
    mutationFn: async ({ id }) => { await apiClient.delete(`/api/transactions/${id}`); },
    onSuccess: (_, vars) => invalidatePortfolioQueries(qc, vars.portfolio_id),
  });
}

// ── Bulk transaction import (Excel) ─────────────────────────────────────────

export interface ImportRowResolved {
  portfolio_id: number;
  account_id: number;
  portfolio_name: string;
  account_name: string;
  date: string;
  type: string;
  operation: string | null;
  ticker: string;
  currency: string;
  exchange_rate: number;
  quantity: number;
  unit_price: number;
  fees: ImportResolvedFee[];
  linked_to_row: number | null;
}

export interface ImportResolvedFee {
  ticker: string;
  amount: number;
  currency: string;
}

export interface ImportDuplicateRef {
  kind: 'db' | 'file';
  transaction_id?: number | null;
  row_number?: number | null;
}

export interface ImportRowResult {
  row_number: number;
  status: 'ok' | 'error' | 'duplicate';
  sens: string | null;
  resolved: ImportRowResolved | null;
  /** Coded like an API error: translated under apiErrors.<code> (utils/errors.ts). */
  errors: CodedDetail[];
  warnings: CodedDetail[];
  duplicate_of: ImportDuplicateRef | null;
}

export interface ImportSummary {
  total_rows: number;
  ok: number;
  errors: number;
  duplicates: number;
}

export interface ImportValidateResponse {
  rows: ImportRowResult[];
  summary: ImportSummary;
}

export interface ImportCommitResponse {
  status: string;
  imported_count: number;
  created_transaction_ids: number[];
}

export function useValidateImport() {
  return useMutation<ImportValidateResponse, Error, File>({
    mutationFn: async (file) => {
      const form = new FormData();
      form.append('file', file);
      return (await apiClient.post<ImportValidateResponse>(
        '/api/transactions/import/validate', form, { headers: { 'Content-Type': 'multipart/form-data' } },
      )).data;
    },
  });
}

/**
 * The portfolios an import commit writes to: each included row's resolved portfolio (a file can
 * target several), plus the page's own portfolio.
 */
export function importedPortfolioIds(
  rows: ImportRowResult[], includeRows: number[], portfolioId: number | string,
): string[] {
  const included = new Set(includeRows);
  const ids = new Set([String(portfolioId)]);
  rows.forEach((r) => {
    if (included.has(r.row_number) && r.resolved) ids.add(String(r.resolved.portfolio_id));
  });
  return [...ids];
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation<
    ImportCommitResponse, Error,
    { file: File; includeRows: number[]; rows: ImportRowResult[]; portfolioId: number | string }
  >({
    mutationFn: async ({ file, includeRows }) => {
      const form = new FormData();
      form.append('file', file);
      form.append('include_rows', JSON.stringify(includeRows));
      return (await apiClient.post<ImportCommitResponse>(
        '/api/transactions/import/commit', form, { headers: { 'Content-Type': 'multipart/form-data' } },
      )).data;
    },
    onSuccess: (_, vars) => importedPortfolioIds(vars.rows, vars.includeRows, vars.portfolioId)
      .forEach((id) => invalidatePortfolioQueries(qc, id)),
  });
}
