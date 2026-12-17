// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for api/queries.ts: prices, holdings, ETF composition, TRI, dashboard, snapshots, TWRR
 * and the snapshot recompute task. Mocks apiClient.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { makeWrapper } from '../../tests/utils/react-query-wrapper';
import apiClient from './client';
import {
  triggerRecompute, getTaskStatus, usePrices, useCreatePrice, useHoldings, useHoldingsAtDate,
  useTRI, useDashboard, useDailySnapshots, useMonthlySnapshots, useDailyWithPools, useTWRR,
  useEtfComposition,
} from './queries';

vi.mock('./client', async () => (await import('../../tests/utils/api-client-mock')).apiClientMock());

const mockGet = vi.mocked(apiClient.get);
const mockPost = vi.mocked(apiClient.post);

describe('api/queries async functions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Admin functions ────────────────────────────────────────────────────────

  describe('triggerRecompute', () => {
    it('POSTs to /api/admin/recompute-snapshots and returns task_id', async () => {
      mockPost.mockResolvedValueOnce({ data: { task_id: 'abc-123' } } as any);

      const result = await triggerRecompute('2024-01-01', '2024-12-31');

      expect(mockPost).toHaveBeenCalledWith('/api/admin/recompute-snapshots', {
        start_date: '2024-01-01',
        end_date: '2024-12-31',
      });
      expect(result).toBe('abc-123');
    });
  });

  describe('getTaskStatus', () => {
    it('GETs /api/admin/task/:id and returns status', async () => {
      const status = { task_id: 'abc-123', state: 'SUCCESS', current: 10, total: 10 };
      mockGet.mockResolvedValueOnce({ data: status } as any);

      const result = await getTaskStatus('abc-123');

      expect(mockGet).toHaveBeenCalledWith('/api/admin/task/abc-123');
      expect(result).toEqual(status);
    });
  });
});

describe('api/queries React Query hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Prices ──────────────────────────────────────────────────────────────────

  describe('usePrices', () => {
    it('fetches prices when ticker is defined', async () => {
      const prices = [{ ticker: 'AAPL', date: '2024-01-01', price: 150, currency: 'USD', source: 'yahoo' }];
      mockGet.mockResolvedValueOnce({ data: prices } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePrices('AAPL'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/prices/', expect.objectContaining({
        params: { ticker: 'AAPL' },
      }));
    });

    it('is disabled when ticker is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => usePrices(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useCreatePrice', () => {
    it('POSTs to /api/prices/ with source defaulting to manual', async () => {
      const priceData = { ticker: 'AAPL', date: '2024-01-01', price: 150, currency: 'USD' };
      mockPost.mockResolvedValueOnce({ data: { ...priceData, source: 'manual' } } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCreatePrice(), { wrapper });

      await result.current.mutateAsync(priceData);
      expect(mockPost).toHaveBeenCalledWith('/api/prices/', expect.objectContaining({
        ticker: 'AAPL',
        source: 'manual',
      }));
    });

    it('POSTs with explicit source', async () => {
      const priceData = { ticker: 'AAPL', date: '2024-01-01', price: 150, currency: 'USD', source: 'yahoo' };
      mockPost.mockResolvedValueOnce({ data: priceData } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCreatePrice(), { wrapper });

      await result.current.mutateAsync(priceData);
      expect(mockPost).toHaveBeenCalledWith('/api/prices/', expect.objectContaining({ source: 'yahoo' }));
    });
  });

  // ── Holdings ──────────────────────────────────────────────────────────────

  describe('useHoldings', () => {
    it('fetches holdings when userId is defined', async () => {
      const holdings = [{ ticker: 'AAPL', quantity: 10 }];
      mockGet.mockResolvedValueOnce({ data: holdings } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useHoldings(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/dashboard/holdings', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useHoldings(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useHoldingsAtDate', () => {
    it('fetches historical holdings when userId and snapDate are both set', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useHoldingsAtDate(1, '2024-01-01'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/dashboard/holdings/history', expect.objectContaining({
        params: expect.objectContaining({ snap_date: '2024-01-01' }),
      }));
    });

    it('is disabled when snapDate is null', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useHoldingsAtDate(1, null), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useHoldingsAtDate(undefined, '2024-01-01'), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useEtfComposition', () => {
    it('fetches composition when ticker is defined', async () => {
      const composition = {
        ticker: 'EXA3.DE', name: 'Franklin FTSE China', top_holdings: [], top_holdings_coverage_pct: 0,
        sector_weightings: [], bond_duration: null, bond_maturity: null, holdings_updated_at: null,
      };
      mockGet.mockResolvedValueOnce({ data: composition } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useEtfComposition('EXA3.DE'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/dashboard/holdings/EXA3.DE/composition');
    });

    it('is disabled when ticker is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useEtfComposition(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  // ── Dashboard ────────────────────────────────────────────────────────────────

  describe('useTRI', () => {
    it('fetches TRI when userId is defined', async () => {
      const tri = { tri_pct: 10, tri_label: '+10%', total_investi: 100000, total_retire: 0, valeur_actuelle: 110000, nb_flux: 5 };
      mockGet.mockResolvedValueOnce({ data: tri } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useTRI(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/dashboard/tri', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useTRI(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useDashboard', () => {
    it('fetches dashboard when userId is defined', async () => {
      const dashboard = { total_eur: 100000 };
      mockGet.mockResolvedValueOnce({ data: dashboard } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDashboard(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/dashboard/', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDashboard(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  // ── Snapshots ────────────────────────────────────────────────────────────────

  describe('useDailySnapshots', () => {
    it('fetches daily snapshots when userId is defined', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDailySnapshots(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/snapshots/daily', expect.anything());
    });

    it('passes dateFrom and dateTo params', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDailySnapshots(1, '2024-01-01', '2024-12-31'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/snapshots/daily', expect.objectContaining({
        params: expect.objectContaining({ date_from: '2024-01-01', date_to: '2024-12-31' }),
      }));
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDailySnapshots(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useMonthlySnapshots', () => {
    it('fetches monthly snapshots when userId is defined', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useMonthlySnapshots(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/snapshots/monthly', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useMonthlySnapshots(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useDailyWithPools', () => {
    it('fetches daily-with-pools when userId is defined', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDailyWithPools(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/snapshots/daily-with-pools', expect.anything());
    });

    it('passes optional dateFrom param', async () => {
      mockGet.mockResolvedValueOnce({ data: [] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDailyWithPools(1, '2024-01-01'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/snapshots/daily-with-pools', expect.objectContaining({
        params: expect.objectContaining({ date_from: '2024-01-01' }),
      }));
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useDailyWithPools(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useTWRR', () => {
    it('fetches TWRR when userId is defined', async () => {
      const twrr = { total: [], offensive: [], defensive: [], pools: {}, positions: {} };
      mockGet.mockResolvedValueOnce({ data: twrr } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useTWRR(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/snapshots/twrr', expect.anything());
    });

    it('is disabled when userId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useTWRR(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });
});
