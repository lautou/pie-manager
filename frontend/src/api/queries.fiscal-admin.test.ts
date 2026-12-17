// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for api/queries.ts: fiscal hooks (capital gains, carry-forwards, current-year PV) and the
 * admin hooks (GitHub update status, system settings). Mocks apiClient.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { makeWrapper } from '../../tests/utils/react-query-wrapper';
import apiClient from './client';
import {
  useCapitalGains, useFiscalCarryForwards, useCreateCarryForward, useUpdateCarryForward,
  useDeleteCarryForward, useFiscalCurrentYearPv, useGitHubUpdateStatus, useSystemSetting,
  useSetSystemSetting, useDeleteSystemSetting,
} from './queries';

vi.mock('./client', async () => (await import('../../tests/utils/api-client-mock')).apiClientMock());

const mockGet = vi.mocked(apiClient.get);
const mockPost = vi.mocked(apiClient.post);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);

describe('api/queries React Query hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── Capital Gains ──────────────────────────────────────────────────────────

  describe('useCapitalGains', () => {
    const mockCapitalGains = {
      portfolio_id: 1,
      tickers: [
        {
          ticker: 'AAPL',
          product_name: 'Apple Inc',
          cump: 140.0,
          qty_held: 10,
          cost_basis_eur: 1400,
          current_value_eur: 1500,
          unrealized_pv: 100,
          realized_pv_total: 50,
          events: [],
        },
      ],
      total_unrealized_pv: 100,
      total_realized_pv: 50,
      total_pv: 150,
    };

    it('fetches GET /api/pv/ when portfolioId is defined', async () => {
      mockGet.mockResolvedValueOnce({ data: mockCapitalGains } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCapitalGains(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockCapitalGains);
      expect(mockGet).toHaveBeenCalledWith('/api/pv/', expect.objectContaining({
        params: expect.objectContaining({ portfolio_id: 1 }),
      }));
    });

    it('passes optional accountId param when provided', async () => {
      mockGet.mockResolvedValueOnce({ data: mockCapitalGains } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCapitalGains(1, 42), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/pv/', expect.objectContaining({
        params: expect.objectContaining({ portfolio_id: 1, account_id: 42 }),
      }));
    });

    it('does not include account_id param when accountId is undefined', async () => {
      mockGet.mockResolvedValueOnce({ data: mockCapitalGains } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCapitalGains(1, undefined), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      const callParams = (mockGet.mock.calls[0][1] as any)?.params;
      expect(callParams).not.toHaveProperty('account_id');
    });

    it('is disabled when portfolioId is undefined', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCapitalGains(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('is disabled when portfolioId is falsy (0)', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCapitalGains(0), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });

    it('accepts string portfolioId (from useParams)', async () => {
      mockGet.mockResolvedValueOnce({ data: mockCapitalGains } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCapitalGains('1'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/pv/', expect.objectContaining({
        params: expect.objectContaining({ portfolio_id: '1' }),
      }));
    });
  });
});

describe('api/queries — fiscal carry-forward hooks', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  const mockCarryForward = { id: 1, portfolio_id: 1, tax_year: 2023, amount_eur: -5000 };

  describe('useFiscalCarryForwards', () => {
    it('GETs /api/fiscal/carry-forward/ when portfolioId is defined', async () => {
      mockGet.mockResolvedValueOnce({ data: [mockCarryForward] } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useFiscalCarryForwards(1), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual([mockCarryForward]);
      expect(mockGet).toHaveBeenCalledWith('/api/fiscal/carry-forward/', expect.objectContaining({
        params: expect.objectContaining({ portfolio_id: 1 }),
      }));
    });

    it('is disabled when portfolioId is falsy', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => useFiscalCarryForwards(undefined), { wrapper });
      expect(result.current.isFetching).toBe(false);
    });
  });

  describe('useCreateCarryForward', () => {
    it('POSTs to /api/fiscal/carry-forward/ and invalidates cache', async () => {
      mockPost.mockResolvedValueOnce({ data: mockCarryForward } as any);

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useCreateCarryForward(), { wrapper });

      await result.current.mutateAsync({ portfolio_id: 1, tax_year: 2023, amount_eur: -5000 });

      expect(mockPost).toHaveBeenCalledWith('/api/fiscal/carry-forward/', expect.objectContaining({ tax_year: 2023 }));
      expect(invalidateSpy.mock.calls).toEqual([[{ queryKey: ['fiscal-carry-forward', '1'] }]]);
    });
  });

  describe('useUpdateCarryForward', () => {
    it('PUTs to /api/fiscal/carry-forward/:id and invalidates cache', async () => {
      const updated = { ...mockCarryForward, amount_eur: -3000 };
      mockPut.mockResolvedValueOnce({ data: updated } as any);

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useUpdateCarryForward(), { wrapper });

      await result.current.mutateAsync({ id: 1, portfolio_id: 1, amount_eur: -3000 });

      expect(mockPut).toHaveBeenCalledWith('/api/fiscal/carry-forward/1', { amount_eur: -3000 });
      expect(invalidateSpy.mock.calls).toEqual([[{ queryKey: ['fiscal-carry-forward', '1'] }]]);
    });
  });

  describe('useDeleteCarryForward', () => {
    it('DELETEs /api/fiscal/carry-forward/:id and invalidates cache', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useDeleteCarryForward(), { wrapper });

      await result.current.mutateAsync({ id: 1, portfolio_id: 1 });

      expect(mockDelete).toHaveBeenCalledWith('/api/fiscal/carry-forward/1');
      expect(invalidateSpy.mock.calls).toEqual([[{ queryKey: ['fiscal-carry-forward', '1'] }]]);
    });
  });
});

describe('api/queries — useFiscalCurrentYearPv', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  const mockFiscalPv = { year: 2025, net_realized_pv: 1500, details: [], loss_harvesting_candidates: [] };

  it('GETs /api/fiscal/current-year-pv/ with portfolioId', async () => {
    mockGet.mockResolvedValueOnce({ data: mockFiscalPv } as any);

    const wrapper = makeWrapper();
    const { result } = renderHook(() => useFiscalCurrentYearPv(1), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockFiscalPv);
    expect(mockGet).toHaveBeenCalledWith('/api/fiscal/current-year-pv/', expect.objectContaining({
      params: expect.objectContaining({ portfolio_id: 1 }),
    }));
  });

  it('passes year param when provided', async () => {
    mockGet.mockResolvedValueOnce({ data: mockFiscalPv } as any);

    const wrapper = makeWrapper();
    const { result } = renderHook(() => useFiscalCurrentYearPv(1, 2024), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockGet).toHaveBeenCalledWith('/api/fiscal/current-year-pv/', expect.objectContaining({
      params: expect.objectContaining({ year: 2024 }),
    }));
  });

  it('is disabled when portfolioId is falsy', () => {
    const wrapper = makeWrapper();
    const { result } = renderHook(() => useFiscalCurrentYearPv(undefined), { wrapper });
    expect(result.current.isFetching).toBe(false);
  });
});

describe('api/queries — useGitHubUpdateStatus', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('GETs /api/admin/github-update-status', async () => {
    const status = { status: 'up_to_date', current_version: '0.4.0', latest_version: '0.4.0', release_url: null, checked_at: null, error: null };
    mockGet.mockResolvedValueOnce({ data: status } as any);

    const wrapper = makeWrapper();
    const { result } = renderHook(() => useGitHubUpdateStatus(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(status);
    expect(mockGet).toHaveBeenCalledWith('/api/admin/github-update-status');
  });
});

describe('api/queries — system settings hooks', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  describe('useSystemSetting', () => {
    it('GETs /api/admin/settings/:key', async () => {
      const setting = { key: 'ttf_rate', value: '0.004' };
      mockGet.mockResolvedValueOnce({ data: setting } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useSystemSetting('ttf_rate'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(setting);
      expect(mockGet).toHaveBeenCalledWith('/api/admin/settings/ttf_rate');
    });
  });

  describe('useSetSystemSetting', () => {
    it('PUTs to /api/admin/settings/:key and invalidates', async () => {
      const setting = { key: 'ttf_rate', value: '0.003' };
      mockPut.mockResolvedValueOnce({ data: setting } as any);

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useSetSystemSetting(), { wrapper });

      await result.current.mutateAsync({ key: 'ttf_rate', value: '0.003' });

      expect(mockPut).toHaveBeenCalledWith('/api/admin/settings/ttf_rate', { value: '0.003' });
      expect(invalidateSpy.mock.calls).toEqual([[{ queryKey: ['system-setting', 'ttf_rate'] }]]);
    });
  });

  describe('useDeleteSystemSetting', () => {
    it('DELETEs /api/admin/settings/:key and invalidates', async () => {
      mockDelete.mockResolvedValueOnce({} as any);

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      const wrapper = makeWrapper(qc);
      const { result } = renderHook(() => useDeleteSystemSetting(), { wrapper });

      await result.current.mutateAsync('ttf_rate');

      expect(mockDelete).toHaveBeenCalledWith('/api/admin/settings/ttf_rate');
      expect(invalidateSpy.mock.calls).toEqual([[{ queryKey: ['system-setting', 'ttf_rate'] }]]);
    });
  });
});
