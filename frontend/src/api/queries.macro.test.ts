// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for api/queries.ts: the macro indicators (growth/inflation/quadrant, regions, and the
 * country, sector, equity-premium and bond performance configs). Mocks apiClient.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { makeWrapper } from '../../tests/utils/react-query-wrapper';
import apiClient from './client';
import {
  useGrowthIndicator, useInflationIndicator, useQuadrant, useMacroRegions, createMacroRegion,
  updateMacroRegion, deleteMacroRegion, useCountryPerformance, useCountryPerfConfigs,
  createCountryPerfConfig, updateCountryPerfConfig, deleteCountryPerfConfig, useSectorPerformance,
  useSectorPerfConfigs, createSectorPerfConfig, updateSectorPerfConfig, deleteSectorPerfConfig,
  useEquityPremium, useEquityPremiumConfigs, createEquityPremiumConfig, updateEquityPremiumConfig,
  deleteEquityPremiumConfig, useBondPerformance, useBondPerfConfigs, createBondPerfConfig,
  updateBondPerfConfig, deleteBondPerfConfig,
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

  // ── Macro indicators ─────────────────────────────────────────────────────────

  const ratioIndicatorFixture = {
    dates: ['2020-01-01'], ratio: [100], moving_avg: [95], ma_years: 7, status: 'above', latest_date: '2020-01-01',
    numerator_ticker: '^SPXEW', denominator_ticker: 'CL=F',
    numerator_label: 'S&P 500 Equal Weight', denominator_label: 'Pétrole (WTI)',
  };

  describe('useGrowthIndicator', () => {
    it('fetches the growth indicator for the given region', async () => {
      mockGet.mockResolvedValueOnce({ data: ratioIndicatorFixture } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useGrowthIndicator('fr'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/growth', { params: { region: 'fr' } });
      expect(result.current.data).toEqual(ratioIndicatorFixture);
    });
  });

  describe('useInflationIndicator', () => {
    it('fetches the inflation indicator for the given region', async () => {
      mockGet.mockResolvedValueOnce({ data: ratioIndicatorFixture } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useInflationIndicator('world'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/inflation', { params: { region: 'world' } });
    });
  });

  describe.each([
    ['useGrowthIndicator', useGrowthIndicator],
    ['useInflationIndicator', useInflationIndicator],
    ['useQuadrant', useQuadrant],
  ])('%s without a region yet', (_name, hook) => {
    it('sends no request until a region is selected', () => {
      const wrapper = makeWrapper();
      const { result } = renderHook(() => hook(''), { wrapper });
      expect(result.current.fetchStatus).toBe('idle');
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('useQuadrant', () => {
    it('fetches the quadrant classification for the given region', async () => {
      const quadrantFixture = {
        quadrant: 'goldilocks', growth_confidence: 0.5, inflation_confidence: 0.5,
        overall_confidence: 0.5, growth_status: 'above', inflation_status: 'above',
        latest_date: '2026-08-01',
      };
      mockGet.mockResolvedValueOnce({ data: quadrantFixture } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useQuadrant('fr'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/quadrant', { params: { region: 'fr' } });
      expect(result.current.data).toEqual(quadrantFixture);
    });
  });

  describe('useMacroRegions', () => {
    it('fetches the region list', async () => {
      const regions = [{
        code: 'us', label: 'États-Unis', equity_ticker: '^SPXEW', bond_ticker: 'GOVT',
        equity_label: 'S&P 500 Equal Weight', bond_label: 'Obligations Trésor américain',
      }];
      mockGet.mockResolvedValueOnce({ data: regions } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useMacroRegions(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/regions');
      expect(result.current.data).toEqual(regions);
    });
  });

  describe('createMacroRegion', () => {
    it('posts a new region', async () => {
      const region = {
        code: 'de', label: 'Allemagne', equity_ticker: '^GDAXI', bond_ticker: 'BUND',
        equity_label: 'DAX 40', bond_label: 'Bund 10 ans',
      };
      mockPost.mockResolvedValueOnce({ data: region } as any);
      const result = await createMacroRegion(region);
      expect(mockPost).toHaveBeenCalledWith('/api/indicators/regions', region);
      expect(result).toEqual(region);
    });
  });

  describe('updateMacroRegion', () => {
    it('puts region changes', async () => {
      const body = {
        label: 'Deutschland', equity_ticker: 'EWG', bond_ticker: 'BUNL',
        equity_label: 'iShares MSCI Germany', bond_label: 'Bund 10-15 ans',
      };
      const updated = { code: 'de', ...body };
      mockPut.mockResolvedValueOnce({ data: updated } as any);
      const result = await updateMacroRegion('de', body);
      expect(mockPut).toHaveBeenCalledWith('/api/indicators/regions/de', body);
      expect(result).toEqual(updated);
    });
  });

  describe('deleteMacroRegion', () => {
    it('deletes a region by code', async () => {
      mockDelete.mockResolvedValueOnce({} as any);
      await deleteMacroRegion('de');
      expect(mockDelete).toHaveBeenCalledWith('/api/indicators/regions/de');
    });
  });

  describe('useCountryPerformance', () => {
    it('fetches the country performance ranking', async () => {
      const entries = [
        { code: 'us', label: 'États-Unis', currency: 'USD', perf_pct: 20.19, latest_date: '2026-07-19', anchor_date: '2025-07-19' },
      ];
      mockGet.mockResolvedValueOnce({ data: entries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCountryPerformance(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/country-performance');
      expect(result.current.data).toEqual(entries);
    });
  });

  describe('useCountryPerfConfigs', () => {
    it('fetches the country configuration list', async () => {
      const countries = [{ code: 'us', label: 'États-Unis', index_ticker: '^GSPC', currency: 'USD' }];
      mockGet.mockResolvedValueOnce({ data: countries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useCountryPerfConfigs(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/country-performance/countries');
      expect(result.current.data).toEqual(countries);
    });
  });

  describe('createCountryPerfConfig', () => {
    it('posts a new country', async () => {
      const country = { code: 'de', label: 'Allemagne', index_ticker: '^GDAXI', currency: 'EUR', index_label: 'DAX 40' };
      mockPost.mockResolvedValueOnce({ data: country } as any);
      const result = await createCountryPerfConfig(country);
      expect(mockPost).toHaveBeenCalledWith('/api/indicators/country-performance/countries', country);
      expect(result).toEqual(country);
    });
  });

  describe('updateCountryPerfConfig', () => {
    it('puts country changes', async () => {
      const body = { label: 'Deutschland', index_ticker: 'EWG', currency: 'EUR', index_label: 'DAX ETF' };
      const updated = { code: 'de', ...body };
      mockPut.mockResolvedValueOnce({ data: updated } as any);
      const result = await updateCountryPerfConfig('de', body);
      expect(mockPut).toHaveBeenCalledWith('/api/indicators/country-performance/countries/de', body);
      expect(result).toEqual(updated);
    });
  });

  describe('deleteCountryPerfConfig', () => {
    it('deletes a country by code', async () => {
      mockDelete.mockResolvedValueOnce({} as any);
      await deleteCountryPerfConfig('de');
      expect(mockDelete).toHaveBeenCalledWith('/api/indicators/country-performance/countries/de');
    });
  });

  describe('useSectorPerformance', () => {
    it('fetches the sector performance ranking', async () => {
      const entries = [
        { code: 'or', label: 'Or', currency: 'USD', perf_pct: 20.19, latest_date: '2026-07-19', anchor_date: '2025-07-19' },
      ];
      mockGet.mockResolvedValueOnce({ data: entries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useSectorPerformance(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/sector-performance');
      expect(result.current.data).toEqual(entries);
    });
  });

  describe('useSectorPerfConfigs', () => {
    it('fetches the sector configuration list', async () => {
      const sectors = [{ code: 'or', label: 'Or', index_ticker: 'GC=F', currency: 'USD' }];
      mockGet.mockResolvedValueOnce({ data: sectors } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useSectorPerfConfigs(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/sector-performance/sectors');
      expect(result.current.data).toEqual(sectors);
    });
  });

  describe('createSectorPerfConfig', () => {
    it('posts a new sector', async () => {
      const sector = { code: 'metaux', label: 'Métaux industriels', index_ticker: 'DBB', currency: 'USD', index_label: 'Invesco DB Base Metals Fund' };
      mockPost.mockResolvedValueOnce({ data: sector } as any);
      const result = await createSectorPerfConfig(sector);
      expect(mockPost).toHaveBeenCalledWith('/api/indicators/sector-performance/sectors', sector);
      expect(result).toEqual(sector);
    });
  });

  describe('updateSectorPerfConfig', () => {
    it('puts sector changes', async () => {
      const body = { label: 'Or physique', index_ticker: 'GC=F', currency: 'USD', index_label: 'Gold Futures' };
      const updated = { code: 'or', ...body };
      mockPut.mockResolvedValueOnce({ data: updated } as any);
      const result = await updateSectorPerfConfig('or', body);
      expect(mockPut).toHaveBeenCalledWith('/api/indicators/sector-performance/sectors/or', body);
      expect(result).toEqual(updated);
    });
  });

  describe('deleteSectorPerfConfig', () => {
    it('deletes a sector by code', async () => {
      mockDelete.mockResolvedValueOnce({} as any);
      await deleteSectorPerfConfig('or');
      expect(mockDelete).toHaveBeenCalledWith('/api/indicators/sector-performance/sectors/or');
    });
  });

  describe('useEquityPremium', () => {
    it('fetches the equity risk premium ranking', async () => {
      const entries = [
        { code: 'us', label: 'États-Unis', premium_pct: 2.5, equity_yield_pct: 4.0, bond_yield_pct: 1.5,
          equity_label: 'S&P 500 (SPY)', bond_label: 'Trésor US (IEF)', asof_date: '2026-07-19' },
      ];
      mockGet.mockResolvedValueOnce({ data: entries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useEquityPremium(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/equity-premium');
      expect(result.current.data).toEqual(entries);
    });
  });

  describe('useEquityPremiumConfigs', () => {
    it('fetches the equity premium country list', async () => {
      const countries = [{ code: 'us', label: 'États-Unis', equity_ticker: 'SPY', bond_ticker: 'IEF', equity_label: 'S&P 500', bond_label: 'Trésor US' }];
      mockGet.mockResolvedValueOnce({ data: countries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useEquityPremiumConfigs(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/equity-premium/countries');
      expect(result.current.data).toEqual(countries);
    });
  });

  describe('createEquityPremiumConfig', () => {
    it('posts a new country', async () => {
      const country = { code: 'de', label: 'Allemagne', equity_ticker: 'EWG', bond_ticker: 'EXX6.DE', equity_label: 'Actions allemandes (EWG)', bond_label: 'Bund (EXX6.DE)' };
      mockPost.mockResolvedValueOnce({ data: country } as any);
      const result = await createEquityPremiumConfig(country);
      expect(mockPost).toHaveBeenCalledWith('/api/indicators/equity-premium/countries', country);
      expect(result).toEqual(country);
    });
  });

  describe('updateEquityPremiumConfig', () => {
    it('puts country changes', async () => {
      const body = { label: 'USA', equity_ticker: 'SPY', bond_ticker: 'IEF', equity_label: 'S&P 500 Index', bond_label: 'US Treasury 7-10y' };
      const updated = { code: 'us', ...body };
      mockPut.mockResolvedValueOnce({ data: updated } as any);
      const result = await updateEquityPremiumConfig('us', body);
      expect(mockPut).toHaveBeenCalledWith('/api/indicators/equity-premium/countries/us', body);
      expect(result).toEqual(updated);
    });
  });

  describe('deleteEquityPremiumConfig', () => {
    it('deletes a country by code', async () => {
      mockDelete.mockResolvedValueOnce({} as any);
      await deleteEquityPremiumConfig('us');
      expect(mockDelete).toHaveBeenCalledWith('/api/indicators/equity-premium/countries/us');
    });
  });

  describe('useBondPerformance', () => {
    it('fetches the sovereign bond performance ranking', async () => {
      const entries = [
        { code: 'us', label: 'États-Unis', currency: 'USD', perf_pct: -2.5, latest_date: '2026-09-06', anchor_date: '2025-09-06', index_label: 'Trésor américain 7-10 ans (IEF)' },
      ];
      mockGet.mockResolvedValueOnce({ data: entries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useBondPerformance(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/bond-performance');
      expect(result.current.data).toEqual(entries);
    });
  });

  describe('useBondPerfConfigs', () => {
    it('fetches the bond configuration list', async () => {
      const countries = [{ code: 'us', label: 'États-Unis', index_ticker: 'IEF', currency: 'USD', index_label: 'Trésor américain 7-10 ans (IEF)' }];
      mockGet.mockResolvedValueOnce({ data: countries } as any);

      const wrapper = makeWrapper();
      const { result } = renderHook(() => useBondPerfConfigs(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockGet).toHaveBeenCalledWith('/api/indicators/bond-performance/countries');
      expect(result.current.data).toEqual(countries);
    });
  });

  describe('createBondPerfConfig', () => {
    it('posts a new bond country', async () => {
      const country = { code: 'kr', label: 'Corée du Sud', index_ticker: '148070.KS', currency: 'KRW', index_label: "Obligations d'État coréennes 10 ans" };
      mockPost.mockResolvedValueOnce({ data: country } as any);
      const result = await createBondPerfConfig(country);
      expect(mockPost).toHaveBeenCalledWith('/api/indicators/bond-performance/countries', country);
      expect(result).toEqual(country);
    });
  });

  describe('updateBondPerfConfig', () => {
    it('puts bond country changes', async () => {
      const body = { label: 'USA', index_ticker: 'IEF', currency: 'USD', index_label: 'US Treasury 7-10y' };
      const updated = { code: 'us', ...body };
      mockPut.mockResolvedValueOnce({ data: updated } as any);
      const result = await updateBondPerfConfig('us', body);
      expect(mockPut).toHaveBeenCalledWith('/api/indicators/bond-performance/countries/us', body);
      expect(result).toEqual(updated);
    });
  });

  describe('deleteBondPerfConfig', () => {
    it('deletes a bond country by code', async () => {
      mockDelete.mockResolvedValueOnce({} as any);
      await deleteBondPerfConfig('us');
      expect(mockDelete).toHaveBeenCalledWith('/api/indicators/bond-performance/countries/us');
    });
  });
});
