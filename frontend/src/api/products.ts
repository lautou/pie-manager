// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidateKeys } from './invalidation';
import { useInvalidatingMutation } from './mutation';
import type { Product } from '../types';

export function useProducts() {
  return useQuery<Product[]>({
    queryKey: qk.products(),
    queryFn: async () => (await apiClient.get<Product[]>('/api/products/')).data,
  });
}

export interface ProductPayload {
  ticker: string;
  name: string;
  category: string;
  instrument_type?: string | null;
  fee_type?: string | null;
  currency: string;
  is_ttf_eligible?: boolean;
}

export async function createProduct(body: ProductPayload): Promise<Product> {
  return (await apiClient.post<Product>('/api/products/', body)).data;
}

export async function updateProduct(ticker: string, body: Partial<Omit<ProductPayload, 'ticker'>>): Promise<Product> {
  return (await apiClient.put<Product>(`/api/products/${ticker}`, body)).data;
}

export async function deleteProduct(ticker: string): Promise<void> {
  await apiClient.delete(`/api/products/${ticker}`);
}

const invalidateProducts = (qc: QueryClient) => invalidateKeys(qc, [qk.products()]);

export const useCreateProduct = () => useInvalidatingMutation(createProduct, invalidateProducts);
export const useUpdateProduct = () => useInvalidatingMutation(updateProduct, invalidateProducts);
export const useDeleteProduct = () => useInvalidatingMutation(deleteProduct, invalidateProducts);
