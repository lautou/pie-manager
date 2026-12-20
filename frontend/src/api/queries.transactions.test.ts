// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for api/queries.ts: the transaction list and linked-fee hooks, create/update/delete, and
 * the bulk Excel import. Mocks apiClient.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { makeWrapper } from '../../tests/utils/react-query-wrapper';
import apiClient from './client';
import {
  useTransactions, useLinkedFees, useCreateTransaction, useUpdateTransaction, useDeleteTransaction,
  useValidateImport, useCommitImport,
} from './queries';

import type { ImportRowResult } from './transactions';
vi.mock('./client', async () => (await import('../../tests/utils/api-client-mock')).apiClientMock());

const mockGet = vi.mocked(apiClient.get);
const mockPost = vi.mocked(apiClient.post);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);

describe('api/queries React Query hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Transactions ────────────────────────────────────────────────────────────

  describe('useTransactions', () => {
    it('fetches transactions when userId is defined', async () => {
      const txns = [{ id: 1, ticker: 'AAPL' }];
      mockGet.mockResolvedValueOnce({ data: txns } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useTransactions(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/transactions/', expect.anything());
    });

    it('fetches transactions with filters', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(
        () => useTransactions(1, { ticker: 'AAPL', limit: 10 }),
        { wrapper }
      );

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/transactions/', expect.objectContaining({
        params: expect.objectContaining({ ticker: 'AAPL', limit: 10 }),
      }));
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useTransactions(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useCreateTransaction', () => {
    it('POSTs to /api/transactions/ and invalidates portfolio caches with string key', async () => {
      const payload = {
        portfolio_id: 1, account_id: 1, date: '2024-01-01',
        type: 'Actif', ticker: 'AAPL', currency: 'USD',
        exchange_rate: 1.1, quantity: 10, unit_price: 150,
      };
      mockPost.mockResolvedValueOnce({ data: { ...payload, id: 1 } } as any);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useCreateTransaction(), { wrapper });

      await result.current.mutateAsync(payload);
      expect(mockPost).toHaveBeenCalledWith('/api/transactions/', payload);

      // Bug fix: portfolio_id must be coerced to STRING to match useParams query keys
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['accounts-summary', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['holdings', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['holdings-history', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['dashboard', '1'] });
      // A sale changes realized gains and the current-year tax simulation, and any trade a
      // pool's allocation
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['capital-gains', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['fiscal-current-year-pv', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pool-allocation', '1'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['snapshots'] });
    });
  });

  describe('useLinkedFees', () => {
    it('fetches the fees linked to one transaction', async () => {
      const fee = { id: 9, linked_transaction_id: 5, ticker: 'FRAIS.COURTAGE.EUR' };
      mockGet.mockResolvedValueOnce({ data: [fee] } as any);
      const { result } = renderHook(() => useLinkedFees('1', 5), { wrapper: makeWrapper() });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/transactions/', {
        params: { portfolio_id: '1', linked_transaction_id: 5 },
      });
      expect(result.current.data).toEqual([fee]);
    });

    it('stays idle without a transaction', () => {
      const { result } = renderHook(() => useLinkedFees('1', undefined), { wrapper: makeWrapper() });
      expect(result.current.fetchStatus).toBe('idle');
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('useUpdateTransaction', () => {
    it('PUTs to /api/transactions/:id and invalidates caches', async () => {
      const tx = { id: 1, portfolio_id: 2, ticker: 'AAPL' };
      mockPut.mockResolvedValueOnce({ data: tx } as any);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useUpdateTransaction(), { wrapper });

      await result.current.mutateAsync({ id: 1, ticker: 'AAPL' } as any);
      expect(mockPut).toHaveBeenCalledWith('/api/transactions/1', { ticker: 'AAPL' });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions', '2'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['snapshots'] });
    });
  });

  describe('useDeleteTransaction', () => {
    it('DELETEs /api/transactions/:id and invalidates caches', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useDeleteTransaction(), { wrapper });

      await result.current.mutateAsync({ id: 5, portfolio_id: 3 });
      expect(mockDelete).toHaveBeenCalledWith('/api/transactions/5');
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions', '3'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['accounts-summary', '3'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['snapshots'] });
    });
  });

  // ── Bulk transaction import ──────────────────────────────────────────────────

  describe('useValidateImport', () => {
    it('POSTs the file as multipart form data to /api/transactions/import/validate', async () => {
      const responseBody = { rows: [], summary: { total_rows: 0, ok: 0, errors: 0, duplicates: 0 } };
      mockPost.mockResolvedValueOnce({ data: responseBody } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useValidateImport(), { wrapper });

      const file = new File(['dummy'], 'import.xlsx');
      const data = await result.current.mutateAsync(file);

      expect(mockPost).toHaveBeenCalledWith(
        '/api/transactions/import/validate',
        expect.any(FormData),
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      const sentForm = mockPost.mock.calls[0][1] as FormData;
      expect(sentForm.get('file')).toBe(file);
      expect(data).toEqual(responseBody);
    });
  });

  describe('useCommitImport', () => {
    it('POSTs the file + include_rows as multipart form data and refreshes every portfolio it writes to', async () => {
      const responseBody = { status: 'ok', imported_count: 2, created_transaction_ids: [10, 11] };
      mockPost.mockResolvedValueOnce({ data: responseBody } as any);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useCommitImport(), { wrapper });

      const file = new File(['dummy'], 'import.xlsx');
      // Row 2 targets portfolio 8, row 3 portfolio 9, excluded row 4 portfolio 10.
      const row = (row_number: number, portfolio_id: number) =>
        ({ row_number, status: 'ok', resolved: { portfolio_id } }) as unknown as ImportRowResult;
      const rows = [row(2, 8), row(3, 9), row(4, 10), { ...row(5, 0), resolved: null }];
      const data = await result.current.mutateAsync({ file, includeRows: [2, 3, 5], rows, portfolioId: 7 });

      expect(mockPost).toHaveBeenCalledWith(
        '/api/transactions/import/commit',
        expect.any(FormData),
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      const sentForm = mockPost.mock.calls[0][1] as FormData;
      expect(sentForm.get('file')).toBe(file);
      expect(sentForm.get('include_rows')).toBe('[2,3,5]');
      expect(data).toEqual(responseBody);
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions', '7'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions', '8'] });
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions', '9'] });
      expect(qc.invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ['transactions', '10'] });
    });
  });
});
