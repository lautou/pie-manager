// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import type { FiscalCarryForward, PortfolioCapitalGains } from '../types';

// ── Capital Gains (Plus-Values) ────────────────────────────────────────────

export function useCapitalGains(portfolioId: number | string | undefined, accountId?: number) {
  return useQuery<PortfolioCapitalGains>({
    queryKey: qk.capitalGains(portfolioId, accountId),
    queryFn: async () =>
      (await apiClient.get<PortfolioCapitalGains>('/api/pv/', {
        params: { portfolio_id: portfolioId, ...(accountId !== undefined ? { account_id: accountId } : {}) },
      })).data,
    enabled: !!portfolioId,
    staleTime: 5 * 60 * 1000,
  });
}

// ── Fiscal Carry-Forward ───────────────────────────────────────────────────

export function useFiscalCarryForwards(portfolioId: number | string | undefined) {
  return useQuery<FiscalCarryForward[]>({
    queryKey: qk.fiscalCarryForwards(portfolioId),
    queryFn: async () =>
      (await apiClient.get<FiscalCarryForward[]>('/api/fiscal/carry-forward/', {
        params: { portfolio_id: portfolioId },
      })).data,
    enabled: !!portfolioId,
  });
}

export function useCreateCarryForward() {
  const qc = useQueryClient();
  return useMutation<
    FiscalCarryForward,
    Error,
    { portfolio_id: number; tax_year: number; amount_eur: number }
  >({
    mutationFn: async (body) =>
      (await apiClient.post<FiscalCarryForward>('/api/fiscal/carry-forward/', body)).data,
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: qk.fiscalCarryForwards(vars.portfolio_id) }),
  });
}

export function useUpdateCarryForward() {
  const qc = useQueryClient();
  return useMutation<
    FiscalCarryForward,
    Error,
    { id: number; portfolio_id: number; amount_eur: number }
  >({
    mutationFn: async ({ id, amount_eur }) =>
      (await apiClient.put<FiscalCarryForward>(`/api/fiscal/carry-forward/${id}`, { amount_eur })).data,
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: qk.fiscalCarryForwards(vars.portfolio_id) }),
  });
}

export function useDeleteCarryForward() {
  const qc = useQueryClient();
  return useMutation<void, Error, { id: number; portfolio_id: number }>({
    mutationFn: async ({ id }) => {
      await apiClient.delete(`/api/fiscal/carry-forward/${id}`);
    },
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: qk.fiscalCarryForwards(vars.portfolio_id) }),
  });
}

// ── Fiscal — current-year realized PV (CTO only, excl. JPYEUR=X) ──────────

export interface FiscalPvDetail {
  date: string;
  ticker: string;
  product_name: string;
  qty_sold: number;
  realized_pv: number;
  account_id: number;
  /** Execution price, in the sale's own currency. */
  sell_price: number;
  sell_currency: string;
  /** The same price at the broker's contractual exchange rate. */
  sell_price_eur: number;
}

export interface FiscalLossCandidate {
  account_id: number;
  ticker: string;
  product_name: string;
  qty_held: number;
  cump: number;
  current_value_eur: number;
  unrealized_pv: number;
  /** Latest known quote behind the estimate, in the instrument's quote currency. */
  price: number;
  price_currency: string;
  /** The same quote in EUR — the exact price the loss estimate uses. */
  price_eur: number;
  /** YYYY-MM-DD */
  price_date: string;
}

export interface FiscalCurrentYearPv {
  year: number;
  net_realized_pv: number;
  details: FiscalPvDetail[];
  loss_harvesting_candidates: FiscalLossCandidate[];
}

export function useFiscalCurrentYearPv(portfolioId: number | string | undefined, year?: number) {
  return useQuery<FiscalCurrentYearPv>({
    queryKey: qk.fiscalCurrentYearPv(portfolioId, year),
    queryFn: async () =>
      (await apiClient.get<FiscalCurrentYearPv>('/api/fiscal/current-year-pv/', {
        params: { portfolio_id: portfolioId, ...(year ? { year } : {}) },
      })).data,
    enabled: !!portfolioId,
    staleTime: 5 * 60 * 1000,
  });
}
