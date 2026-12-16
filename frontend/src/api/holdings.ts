// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import type { EtfComposition, Holding } from '../types';

export function useHoldings(userId: number | string | undefined) {
  return useQuery<Holding[]>({
    queryKey: qk.holdings(userId),
    queryFn: async () =>
      (await apiClient.get<Holding[]>('/api/dashboard/holdings', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
  });
}

export function useHoldingsAtDate(userId: number | string | undefined, snapDate: string | null) {
  return useQuery<Holding[]>({
    queryKey: qk.holdingsAtDate(userId, snapDate),
    queryFn: async () =>
      (await apiClient.get<Holding[]>('/api/dashboard/holdings/history', {
        params: { portfolio_id: userId, snap_date: snapDate },
      })).data,
    enabled: !!userId && !!snapDate,
    staleTime: 10 * 60 * 1000,
  });
}

export function useEtfComposition(ticker: string | undefined) {
  return useQuery<EtfComposition>({
    queryKey: qk.etfComposition(ticker),
    queryFn: async () =>
      (await apiClient.get<EtfComposition>(`/api/dashboard/holdings/${ticker}/composition`)).data,
    enabled: !!ticker,
    staleTime: 60 * 60 * 1000, // composition data refreshes weekly server-side
  });
}
