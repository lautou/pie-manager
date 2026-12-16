// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import apiClient from './client';
import { invalidateKeys } from './invalidation';
import { useInvalidatingMutation } from './mutation';

/**
 * Shared list/create/update/delete hooks for every "code-keyed universe" CRUD table
 * (macro regions, country/sector-performance/equity-premium/bond universes), mirroring
 * app/services/code_keyed_crud.py's factory on the backend. A change refreshes the list and
 * the data computed from it (`dependentKeys`).
 */
export function makeCrudHooks<T extends { code: string }>(
  basePath: string, listKey: QueryKey, dependentKeys: QueryKey[],
) {
  const create = async (body: T): Promise<T> => (await apiClient.post<T>(basePath, body)).data;
  const update = async (code: string, body: Omit<T, 'code'>): Promise<T> =>
    (await apiClient.put<T>(`${basePath}/${code}`, body)).data;
  const remove = async (code: string): Promise<void> => {
    await apiClient.delete(`${basePath}/${code}`);
  };
  const invalidate = (qc: QueryClient) => invalidateKeys(qc, [listKey, ...dependentKeys]);
  return {
    useList: () => useQuery<T[]>({
      queryKey: listKey,
      queryFn: async () => (await apiClient.get<T[]>(basePath)).data,
    }),
    create,
    update,
    delete: remove,
    useCreate: () => useInvalidatingMutation(create, invalidate),
    useUpdate: () => useInvalidatingMutation(update, invalidate),
    useDelete: () => useInvalidatingMutation(remove, invalidate),
  };
}
