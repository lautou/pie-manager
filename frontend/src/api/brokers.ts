// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidateBrokerDependents, invalidateBrokerSaveDependents } from './invalidation';
import { useInvalidatingMutation } from './mutation';
import type { AccountSummary, Broker, CommissionTier } from '../types';

export function useBrokers(userId: number | string | undefined) {
  return useQuery<Broker[]>({
    queryKey: qk.portfolioBrokers(userId),
    queryFn: async () =>
      (await apiClient.get<Broker[]>('/api/brokers/', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
  });
}

export function useAllBrokers() {
  return useQuery<Broker[]>({
    queryKey: qk.allBrokers(),
    queryFn: async () =>
      (await apiClient.get<Broker[]>('/api/brokers/')).data,
  });
}

export function useAccountsSummary(userId: number | string | undefined) {
  return useQuery<AccountSummary[]>({
    queryKey: qk.accountsSummary(userId),
    queryFn: async () =>
      (await apiClient.get<AccountSummary[]>('/api/brokers/summary', { params: { portfolio_id: userId } })).data,
    enabled: !!userId,
  });
}

/** Everything a broker's popup saves (PUT /api/brokers/{id} and POST /api/brokers/). */
export interface BrokerSaveBody {
  name: string;
  currency: string;
  cash_currencies: string[];
  color: string | null;
  is_cto: boolean;
  portfolio_ids: number[];
  default_fee_tickers: string[];
  commission_schedule: CommissionTier[];
  commission_sale_rate: number;
  include_fees_in_cump: boolean;
  allowed_tickers: string[] | null;
  monthly_free_eur: number | null;
  above_monthly_rate: number;
  weekend_rate: number | null;
}

/** Creates a broker; the settings left out take their defaults. */
export async function createBrokerAPI(body: Pick<BrokerSaveBody, 'name'> & Partial<BrokerSaveBody>): Promise<Broker> {
  return (await apiClient.post<Broker>('/api/brokers/', body)).data;
}

export async function updateBrokerPortfoliosAPI(brokerId: number, portfolioIds: number[]): Promise<Broker> {
  return (await apiClient.put<Broker>(`/api/brokers/${brokerId}/portfolios`, { portfolio_ids: portfolioIds })).data;
}

/** Saves the fields sent, all or none (one transaction); the others stay as they are. */
export async function updateBrokerAPI(brokerId: number, body: Partial<BrokerSaveBody>): Promise<Broker> {
  return (await apiClient.put<Broker>(`/api/brokers/${brokerId}`, body)).data;
}

export async function deleteBrokerAPI(brokerId: number): Promise<void> {
  await apiClient.delete(`/api/brokers/${brokerId}`);
}

// A broker's popup saves its currencies, CTO flag and fees-in-CUMP setting at once: each reaches
// beyond the broker list.
export const useCreateBroker = () => useInvalidatingMutation(createBrokerAPI, invalidateBrokerSaveDependents);
export const useUpdateBroker = () => useInvalidatingMutation(updateBrokerAPI, invalidateBrokerSaveDependents);
// (Un)linking a portfolio creates or deletes its account and wallets.
export const useUpdateBrokerPortfolios = () => useInvalidatingMutation(updateBrokerPortfoliosAPI, invalidateBrokerDependents);
export const useDeleteBroker = () => useInvalidatingMutation(deleteBrokerAPI, invalidateBrokerDependents);
