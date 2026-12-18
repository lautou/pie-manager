// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidatePoolDependents } from './invalidation';
import { useInvalidatingMutation } from './mutation';
import type { Pool, PoolAllocation, PoolListItem } from '../types';

export function usePools(userId: number | string | undefined) {
  return useQuery<PoolListItem[]>({
    queryKey: qk.pools(userId),
    queryFn: async () =>
      (await apiClient.get<PoolListItem[]>('/api/pools/', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
  });
}

export function usePoolProducts(poolId: number | null) {
  return useQuery<{ pool_id: number; ticker: string }[]>({
    queryKey: qk.poolProducts(poolId),
    queryFn: async () =>
      (await apiClient.get(`/api/pools/${poolId}/products`)).data,
    enabled: poolId !== null,
  });
}

export function usePoolAllocation(portfolioId: number | string | undefined, poolId: number | null) {
  return useQuery<PoolAllocation>({
    queryKey: qk.poolAllocation(portfolioId, poolId),
    queryFn: async () =>
      (await apiClient.get<PoolAllocation>(`/api/pools/${poolId}/allocation`, {
        params: { portfolio_id: portfolioId },
      })).data,
    enabled: !!portfolioId && poolId !== null,
  });
}

export async function createPool(body: Omit<Pool, 'id'>): Promise<Pool> {
  return (await apiClient.post<Pool>('/api/pools/', body)).data;
}

export async function updatePool(poolId: number, body: Partial<Omit<Pool, 'id' | 'portfolio_id'>>): Promise<Pool> {
  return (await apiClient.put<Pool>(`/api/pools/${poolId}`, body)).data;
}

export async function deletePool(poolId: number): Promise<void> {
  await apiClient.delete(`/api/pools/${poolId}`);
}

export async function addTickerToPool(poolId: number, ticker: string): Promise<void> {
  await apiClient.post(`/api/pools/${poolId}/products`, { ticker });
}

export async function removeTickerFromPool(poolId: number, ticker: string): Promise<void> {
  await apiClient.delete(`/api/pools/${poolId}/products/${ticker}`);
}

export const useCreatePool = () => useInvalidatingMutation(createPool, invalidatePoolDependents);
export const useUpdatePool = () => useInvalidatingMutation(updatePool, invalidatePoolDependents);
export const useDeletePool = () => useInvalidatingMutation(deletePool, invalidatePoolDependents);
export const useAddTickerToPool = () => useInvalidatingMutation(addTickerToPool, invalidatePoolDependents);
export const useRemoveTickerFromPool = () => useInvalidatingMutation(removeTickerFromPool, invalidatePoolDependents);
