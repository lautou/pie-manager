// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidateBrokerDependents, invalidateBrokers, invalidateCumpDependents } from './invalidation';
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

export async function createBrokerAPI(body: { name: string; currency: string; cash_currencies?: string[]; color?: string | null; is_cto?: boolean; portfolio_ids?: number[] }): Promise<Broker> {
  return (await apiClient.post<Broker>('/api/brokers/', body)).data;
}

export async function updateBrokerPortfoliosAPI(brokerId: number, portfolioIds: number[]): Promise<Broker> {
  return (await apiClient.put<Broker>(`/api/brokers/${brokerId}/portfolios`, { portfolio_ids: portfolioIds })).data;
}

export async function updateBrokerAPI(brokerId: number, body: { name?: string; currency?: string; cash_currencies?: string[]; color?: string | null; is_cto?: boolean }): Promise<Broker> {
  return (await apiClient.put<Broker>(`/api/brokers/${brokerId}`, body)).data;
}

export async function updateBrokerDefaultFeesAPI(brokerId: number, tickers: string[]): Promise<Broker> {
  return (await apiClient.put<Broker>(`/api/brokers/${brokerId}/default-fees`, { default_fee_tickers: tickers })).data;
}

export async function deleteBrokerAPI(brokerId: number): Promise<void> {
  await apiClient.delete(`/api/brokers/${brokerId}`);
}

export async function putFXCommission(brokerId: number, params: { monthly_free_eur: number | null; above_monthly_rate: number; weekend_rate: number | null }): Promise<void> {
  await apiClient.put(`/api/brokers/${brokerId}/fx-commission`, params);
}

export async function putCommissionSaleRate(brokerId: number, rate: number): Promise<void> {
  await apiClient.put(`/api/brokers/${brokerId}/sale-rate`, { commission_sale_rate: rate });
}

export async function putIncludeFeesInCump(brokerId: number, includeFees: boolean): Promise<void> {
  await apiClient.put(`/api/brokers/${brokerId}/include-fees`, { include_fees_in_cump: includeFees });
}

export async function putCommissionSchedule(brokerId: number, schedule: CommissionTier[]): Promise<void> {
  await apiClient.put(`/api/brokers/${brokerId}/commission`, { commission_schedule: schedule });
}

export async function putAllowedTickers(brokerId: number, tickers: string[] | null): Promise<void> {
  await apiClient.put(`/api/brokers/${brokerId}/allowed-tickers`, { allowed_tickers: tickers });
}

// Creating a broker or changing its currencies or CTO flag reaches beyond the broker list.
export const useCreateBroker = () => useInvalidatingMutation(createBrokerAPI, invalidateBrokerDependents);
export const useUpdateBroker = () => useInvalidatingMutation(updateBrokerAPI, invalidateBrokerDependents);
// (Un)linking a portfolio creates or deletes its account and wallets.
export const useUpdateBrokerPortfolios = () => useInvalidatingMutation(updateBrokerPortfoliosAPI, invalidateBrokerDependents);
// The broker list is cached under ['brokers', pid] and ['brokers', 'all'].
export const useUpdateBrokerDefaultFees = () => useInvalidatingMutation(updateBrokerDefaultFeesAPI, invalidateBrokers);
export const useDeleteBroker = () => useInvalidatingMutation(deleteBrokerAPI, invalidateBrokerDependents);
export const useUpdateFXCommission = () => useInvalidatingMutation(putFXCommission, invalidateBrokers);
export const useUpdateCommissionSaleRate = () => useInvalidatingMutation(putCommissionSaleRate, invalidateBrokers);
export const useUpdateIncludeFeesInCump = () => useInvalidatingMutation(putIncludeFeesInCump, invalidateCumpDependents);
export const useUpdateCommissionSchedule = () => useInvalidatingMutation(putCommissionSchedule, invalidateBrokers);
export const useUpdateAllowedTickers = () => useInvalidatingMutation(putAllowedTickers, invalidateBrokers);
