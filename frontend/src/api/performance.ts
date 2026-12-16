// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import type { Dashboard, DailySnapshot, DailyWithPools, MonthlySnapshot } from '../types';

// ── Dashboard ──────────────────────────────────────────────────────────────

export interface TRIResult {
  tri_pct: number;
  tri_label: string;
  total_investi: number;
  total_retire: number;
  valeur_actuelle: number;
  nb_flux: number;
}

export function useTRI(userId: number | string | undefined) {
  return useQuery<TRIResult>({
    queryKey: qk.tri(userId),
    queryFn: async () =>
      (await apiClient.get<TRIResult>('/api/dashboard/tri', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDashboard(userId: number | string | undefined) {
  return useQuery<Dashboard>({
    queryKey: qk.dashboard(userId),
    queryFn: async () =>
      (await apiClient.get<Dashboard>('/api/dashboard/', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
  });
}

// ── Snapshots ──────────────────────────────────────────────────────────────

export function useDailySnapshots(userId: number | string | undefined, dateFrom?: string, dateTo?: string) {
  return useQuery<DailySnapshot[]>({
    queryKey: qk.dailySnapshots(userId, dateFrom, dateTo),
    queryFn: async () =>
      (await apiClient.get<DailySnapshot[]>('/api/snapshots/daily', {
        params: { portfolio_id: userId, date_from: dateFrom, date_to: dateTo },
      })).data,
    enabled: !!userId,
  });
}

export function useMonthlySnapshots(userId: number | string | undefined) {
  return useQuery<MonthlySnapshot[]>({
    queryKey: qk.monthlySnapshots(userId),
    queryFn: async () =>
      (await apiClient.get<MonthlySnapshot[]>('/api/snapshots/monthly', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
  });
}

export function useDailyWithPools(userId: number | string | undefined, dateFrom?: string) {
  return useQuery<DailyWithPools[]>({
    queryKey: qk.dailyWithPools(userId, dateFrom),
    queryFn: async () =>
      (await apiClient.get<DailyWithPools[]>('/api/snapshots/daily-with-pools', {
        params: { portfolio_id: userId, date_from: dateFrom },
      })).data,
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}


export interface TWRRPoint { date: string; index: number; }
export interface TWRRData {
  total: TWRRPoint[];
  offensive: TWRRPoint[];
  defensive: TWRRPoint[];
  pools: Record<string, TWRRPoint[]>;
  positions: Record<string, TWRRPoint[]>;
}

export function useTWRR(userId: number | string | undefined) {
  return useQuery<TWRRData>({
    queryKey: qk.twrr(userId),
    queryFn: async () =>
      (await apiClient.get<TWRRData>('/api/snapshots/twrr', {
        params: { portfolio_id: userId },
      })).data,
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}

export interface TWRRSummaryResult {
  twrr_total_pct: number;
  twrr_annualized_pct: number;
  period_days: number;
  start_date: string;
  end_date: string;
  start_index: number;
  end_index: number;
}

export function useTWRRSummary(userId: number | string | undefined) {
  return useQuery<TWRRSummaryResult>({
    queryKey: qk.twrrSummary(userId),
    queryFn: async () =>
      (await apiClient.get<TWRRSummaryResult>('/api/dashboard/twrr-summary', {
        params: { portfolio_id: userId },
      })).data,
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
  });
}

export interface RebalancingRequest {
  portfolio_id: number;
  external_injection: number;
  commission_pct: number;
  commission_min: number;
}

// A what-if simulation, not cached: the page re-runs it on every input change.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function simulateRebalancing(body: RebalancingRequest): Promise<any> {
  return (await apiClient.post('/api/dashboard/rebalancing', body)).data;
}
