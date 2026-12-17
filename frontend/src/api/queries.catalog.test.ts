// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for api/queries.ts: pools, products, portfolios and brokers: the plain API functions and
 * the hooks that read or write them. Mocks apiClient.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { makeWrapper } from '../../tests/utils/react-query-wrapper';
import apiClient from './client';
import {
  createPool, updatePool, deletePool, addTickerToPool, removeTickerFromPool, createProduct,
  updateProduct, deleteProduct, usePortfolios, usePortfolio, useCreatePortfolio,
  useRenamePortfolio, useDeletePortfolio, useCreateDemoPortfolio, useBrokers, useAccountsSummary,
  useProducts, invalidatePoolDependents, usePools, usePoolProducts, useAllBrokers, createBrokerAPI,
  updateBrokerPortfoliosAPI, updateBrokerAPI, deleteBrokerAPI, updateBrokerDefaultFeesAPI,
  fetchEcbRate, usePoolAllocation,
} from './queries';

vi.mock('./client', async () => (await import('../../tests/utils/api-client-mock')).apiClientMock());

const mockGet = vi.mocked(apiClient.get);
const mockPost = vi.mocked(apiClient.post);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);

describe('api/queries async functions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Pool functions ─────────────────────────────────────────────────────────

  describe('createPool', () => {
    it('POSTs to /api/pools/ and returns pool data', async () => {
      const pool = { id: 1, portfolio_id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, is_active: true };
      mockPost.mockResolvedValueOnce({ data: pool } as any);

      const result = await createPool({ portfolio_id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, is_active: true });

      expect(mockPost).toHaveBeenCalledWith('/api/pools/', expect.objectContaining({ name: 'Asie' }));
      expect(result).toEqual(pool);
    });
  });

  describe('updatePool', () => {
    it('PUTs to /api/pools/:id and returns pool data', async () => {
      const pool = { id: 2, portfolio_id: 1, name: 'Or', strategy: 'Defensive', target_pct: 0.25, is_active: true };
      mockPut.mockResolvedValueOnce({ data: pool } as any);

      const result = await updatePool(2, { name: 'Or' });

      expect(mockPut).toHaveBeenCalledWith('/api/pools/2', { name: 'Or' });
      expect(result).toEqual(pool);
    });
  });

  describe('deletePool', () => {
    it('DELETEs /api/pools/:id', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      await deletePool(3);

      expect(mockDelete).toHaveBeenCalledWith('/api/pools/3');
    });
  });

  describe('addTickerToPool', () => {
    it('POSTs ticker to /api/pools/:id/products', async () => {
      mockPost.mockResolvedValueOnce({} as any);

      await addTickerToPool(1, 'AAPL');

      expect(mockPost).toHaveBeenCalledWith('/api/pools/1/products', { ticker: 'AAPL' });
    });
  });

  describe('removeTickerFromPool', () => {
    it('DELETEs /api/pools/:id/products/:ticker', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      await removeTickerFromPool(1, 'AAPL');

      expect(mockDelete).toHaveBeenCalledWith('/api/pools/1/products/AAPL');
    });
  });

  // ── Product functions ──────────────────────────────────────────────────────

  describe('createProduct', () => {
    it('POSTs to /api/products/ and returns product data', async () => {
      const product = { ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', currency: 'USD' };
      mockPost.mockResolvedValueOnce({ data: product } as any);

      const result = await createProduct({ ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', currency: 'USD' });

      expect(mockPost).toHaveBeenCalledWith('/api/products/', { ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', currency: 'USD' });
      expect(result).toEqual(product);
    });
  });

  describe('updateProduct', () => {
    it('PUTs to /api/products/:ticker and returns updated product', async () => {
      const product = { ticker: 'AAPL', name: 'Apple Updated', category: 'Actif', currency: 'USD' };
      mockPut.mockResolvedValueOnce({ data: product } as any);

      const result = await updateProduct('AAPL', { name: 'Apple Updated' });

      expect(mockPut).toHaveBeenCalledWith('/api/products/AAPL', { name: 'Apple Updated' });
      expect(result).toEqual(product);
    });
  });

  describe('deleteProduct', () => {
    it('DELETEs /api/products/:ticker', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      await deleteProduct('AAPL');

      expect(mockDelete).toHaveBeenCalledWith('/api/products/AAPL');
    });
  });
});

describe('api/queries React Query hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Portfolios ──────────────────────────────────────────────────────────────

  describe('usePortfolios', () => {
    it('fetches GET /api/portfolios/ and returns data', async () => {
      const portfolios = [{ id: 1, name: 'Portfolio 1', created_at: null }];
      mockGet.mockResolvedValueOnce({ data: portfolios } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePortfolios(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(portfolios);
      expect(mockGet).toHaveBeenCalledWith('/api/portfolios/');
    });
  });

  describe('usePortfolio', () => {
    it('fetches GET /api/portfolios/:id when portfolioId is set', async () => {
      const portfolio = { id: 1, name: 'Portfolio 1', created_at: null };
      mockGet.mockResolvedValueOnce({ data: portfolio } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePortfolio(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/portfolios/1');
    });

    it('is disabled when portfolioId is falsy', async () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePortfolio(0), { wrapper });

      // query should remain idle / not called
      expect(result.current.isFetching).toBe(false);
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('useCreatePortfolio', () => {
    it('exposes mutateAsync that POSTs to /api/portfolios/', async () => {
      const portfolio = { id: 2, name: 'New', created_at: null };
      mockPost.mockResolvedValueOnce({ data: portfolio } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCreatePortfolio(), { wrapper });

      await result.current.mutateAsync({ name: 'New' });
      expect(mockPost).toHaveBeenCalledWith('/api/portfolios/', { name: 'New' });
    });
  });

  describe('useCreateDemoPortfolio', () => {
    it('POSTs to /api/portfolios/demo with no body', async () => {
      const portfolio = { id: 3, name: 'Démo', created_at: null };
      mockPost.mockResolvedValueOnce({ data: portfolio } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCreateDemoPortfolio(), { wrapper });

      const created = await result.current.mutateAsync();
      expect(mockPost).toHaveBeenCalledWith('/api/portfolios/demo');
      expect(created).toEqual(portfolio);
    });
  });

  describe('useRenamePortfolio', () => {
    it('PUTs to /api/portfolios/:id', async () => {
      const portfolio = { id: 1, name: 'Renamed', created_at: null };
      mockPut.mockResolvedValueOnce({ data: portfolio } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useRenamePortfolio(), { wrapper });

      await result.current.mutateAsync({ id: 1, name: 'Renamed' });
      expect(mockPut).toHaveBeenCalledWith('/api/portfolios/1', { name: 'Renamed' });
    });
  });

  describe('useDeletePortfolio', () => {
    it('DELETEs /api/portfolios/:id', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDeletePortfolio(), { wrapper });

      await result.current.mutateAsync(1);
      expect(mockDelete).toHaveBeenCalledWith('/api/portfolios/1');
    });
  });

  // ── Accounts ────────────────────────────────────────────────────────────────

  describe('useBrokers', () => {
    it('fetches accounts when userId is defined', async () => {
      const accounts = [{ id: 1, portfolio_id: 1, name: 'Degiro', currency: 'EUR' }];
      mockGet.mockResolvedValueOnce({ data: accounts } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useBrokers(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/brokers/', expect.objectContaining({ params: { portfolio_id: 1 } }));
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useBrokers(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useAccountsSummary', () => {
    it('fetches /api/accounts/summary when userId is defined', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useAccountsSummary(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/brokers/summary', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useAccountsSummary(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  // ── Products ────────────────────────────────────────────────────────────────

  describe('useProducts', () => {
    it('fetches GET /api/products/', async () => {
      const products = [{ ticker: 'AAPL', name: 'Apple', category: 'Action', currency: 'USD' }];
      mockGet.mockResolvedValueOnce({ data: products } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useProducts(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/products/');
    });
  });

  // ── Pools ───────────────────────────────────────────────────────────────────

  describe('usePools', () => {
    it('fetches pools when userId is defined', async () => {
      const pools = [{ id: 1, portfolio_id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.25, is_active: true }];
      mockGet.mockResolvedValueOnce({ data: pools } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePools(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/pools/', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePools(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('usePoolProducts', () => {
    it('fetches pool products when poolId is not null', async () => {
      const products = [{ pool_id: 1, ticker: 'AAPL' }];
      mockGet.mockResolvedValueOnce({ data: products } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePoolProducts(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/pools/1/products');
    });

    it('is disabled when poolId is null', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePoolProducts(null), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('usePoolAllocation', () => {
    it('fetches pool allocation when portfolioId and poolId are both set', async () => {
      const allocation = { pool_id: 1, pool_name: 'Energie', total_eur: 0, by_sector: [], by_company: [], unclassified_eur: 0, unclassified_pct: 0, holdings_updated_at: null };
      mockGet.mockResolvedValueOnce({ data: allocation } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePoolAllocation(1, 2), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/pools/2/allocation', expect.objectContaining({
        params: { portfolio_id: 1 },
      }));
    });

    it('is disabled when poolId is null', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePoolAllocation(1, null), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });

    it('is disabled when portfolioId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePoolAllocation(undefined, 2), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('invalidatePoolDependents', () => {
    it('refreshes the pool lists and every screen showing pool figures', () => {
      const qc = new QueryClient();
      vi.spyOn(qc, 'invalidateQueries');
      invalidatePoolDependents(qc);
      for (const key of ['pools', 'pool-products', 'pool-allocation', 'holdings', 'dashboard']) {
        expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: [key] });
      }
    });
  });
});

describe('api/queries — useAllBrokers and broker CRUD', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  describe('useAllBrokers', () => {
    it('GETs /api/brokers/ without params', async () => {
      const brokers = [{ id: 1, name: 'Degiro', currency: 'EUR', portfolio_ids: [] }];
      mockGet.mockResolvedValueOnce({ data: brokers } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useAllBrokers(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(brokers);
      expect(mockGet).toHaveBeenCalledWith('/api/brokers/');
    });
  });

  describe('createBrokerAPI', () => {
    it('POSTs to /api/brokers/ and returns broker', async () => {
      const broker = { id: 2, name: 'IBKR', currency: 'USD', portfolio_ids: [1] };
      mockPost.mockResolvedValueOnce({ data: broker } as any);

      const result = await createBrokerAPI({ name: 'IBKR', currency: 'USD', portfolio_ids: [1] });

      expect(mockPost).toHaveBeenCalledWith('/api/brokers/', expect.objectContaining({ name: 'IBKR' }));
      expect(result).toEqual(broker);
    });
  });

  describe('updateBrokerPortfoliosAPI', () => {
    it('PUTs to /api/brokers/:id/portfolios', async () => {
      const broker = { id: 1, name: 'Degiro', currency: 'EUR', portfolio_ids: [1, 2] };
      mockPut.mockResolvedValueOnce({ data: broker } as any);

      const result = await updateBrokerPortfoliosAPI(1, [1, 2]);

      expect(mockPut).toHaveBeenCalledWith('/api/brokers/1/portfolios', { portfolio_ids: [1, 2] });
      expect(result).toEqual(broker);
    });
  });

  describe('updateBrokerDefaultFeesAPI', () => {
    it('PUTs the default fee tickers to /api/brokers/:id/default-fees', async () => {
      const broker = { id: 1, name: 'Morgan Stanley', default_fee_tickers: ['FRAIS.BOURSE.USD'] };
      mockPut.mockResolvedValueOnce({ data: broker } as any);

      const result = await updateBrokerDefaultFeesAPI(1, ['FRAIS.BOURSE.USD']);

      expect(mockPut).toHaveBeenCalledWith('/api/brokers/1/default-fees', { default_fee_tickers: ['FRAIS.BOURSE.USD'] });
      expect(result).toEqual(broker);
    });
  });

  describe('updateBrokerAPI', () => {
    it('PUTs to /api/brokers/:id and returns updated broker', async () => {
      const broker = { id: 1, name: 'Updated', currency: 'EUR', portfolio_ids: [] };
      mockPut.mockResolvedValueOnce({ data: broker } as any);

      const result = await updateBrokerAPI(1, { name: 'Updated', color: '#ff0000' });

      expect(mockPut).toHaveBeenCalledWith('/api/brokers/1', { name: 'Updated', color: '#ff0000' });
      expect(result).toEqual(broker);
    });
  });

  describe('fetchEcbRate', () => {
    it('GETs /api/prices/ecb-rate with the currency and date', async () => {
      const rate = { currency: 'USD', rate: 0.8, ecb_value: 1.25, ecb_date: '2026-02-27' };
      mockGet.mockResolvedValueOnce({ data: rate } as any);
      expect(await fetchEcbRate('USD', '2026-03-01')).toEqual(rate);
      expect(mockGet).toHaveBeenCalledWith('/api/prices/ecb-rate', { params: { currency: 'USD', date: '2026-03-01' } });
    });
  });

  describe('deleteBrokerAPI', () => {
    it('DELETEs /api/brokers/:id', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      await deleteBrokerAPI(5);

      expect(mockDelete).toHaveBeenCalledWith('/api/brokers/5');
    });
  });
});
