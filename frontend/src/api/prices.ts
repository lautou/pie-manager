// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidateKeys } from './invalidation';
import type { AssetPrice } from '../types';

export function usePrices(ticker: string | undefined) {
  return useQuery<AssetPrice[]>({
    queryKey: qk.prices(ticker),
    queryFn: async () =>
      (await apiClient.get<AssetPrice[]>('/api/prices/', { params: { ticker } })).data,
    enabled: !!ticker,
  });
}

export interface PricePayload {
  ticker: string;
  date: string;
  price: number;
  currency: string;
  source?: string;
}

export function useCreatePrice() {
  const qc = useQueryClient();
  return useMutation<AssetPrice, Error, PricePayload>({
    mutationFn: async (body) =>
      (await apiClient.post<AssetPrice>('/api/prices/', { ...body, source: body.source ?? 'manual' })).data,
    onSuccess: (data) => invalidateKeys(qc, [qk.prices(data.ticker), qk.holdingsRoot(), qk.snapshots()]),
  });
}

// ECB reference rate of a currency on a date (or the last business day before), as EUR per
// unit. Only fetched when the user clicks the form's "ECB rate" button: the recorded rate stays
// the broker's contractual one.
export interface EcbRate {
  currency: string;
  rate: number;
  ecb_value: number;
  ecb_date: string;
}

export async function fetchEcbRate(currency: string, date: string): Promise<EcbRate> {
  return (await apiClient.get<EcbRate>('/api/prices/ecb-rate', { params: { currency, date } })).data;
}
