// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidatePortfolios } from './invalidation';
import type { User } from '../types';

export function usePortfolios() {
  return useQuery<User[]>({
    queryKey: qk.portfolios(),
    queryFn: async () => (await apiClient.get<User[]>('/api/portfolios/')).data,
    retry: 30,
    retryDelay: 2000,
  });
}

export function useCreatePortfolio() {
  const qc = useQueryClient();
  return useMutation<User, Error, { name: string }>({
    mutationFn: async (body) => (await apiClient.post<User>('/api/portfolios/', body)).data,
    onSuccess: () => invalidatePortfolios(qc),
  });
}

export function useRenamePortfolio() {
  const qc = useQueryClient();
  return useMutation<User, Error, { id: number; name: string }>({
    mutationFn: async ({ id, name }) => (await apiClient.put<User>(`/api/portfolios/${id}`, { name })).data,
    onSuccess: () => invalidatePortfolios(qc),
  });
}

export function useDeletePortfolio() {
  const qc = useQueryClient();
  return useMutation<void, Error, number>({
    mutationFn: async (id) => { await apiClient.delete(`/api/portfolios/${id}`); },
    onSuccess: () => invalidatePortfolios(qc),
  });
}

export function useCreateDemoPortfolio() {
  const qc = useQueryClient();
  return useMutation<User, Error, void>({
    mutationFn: async () => (await apiClient.post<User>('/api/portfolios/demo')).data,
    onSuccess: () => invalidatePortfolios(qc),
  });
}
