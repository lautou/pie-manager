// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from 'i18next';
import type { Broker, CommissionTier } from '../../types';
import { computeCommission } from '../../utils/commission';

/** One-line summary of a broker's buy commission schedule, shown in the brokers table. */
export function formatScheduleSummary(schedule: CommissionTier[] | null, t: TFunction): string {
  if (!schedule || schedule.length === 0) return '—';
  if (schedule.length === 1 && schedule[0].type === 'flat') return t('brokers.commission.flatSummary', { amount: schedule[0].value.toFixed(2) });
  const example = computeCommission(700, schedule);
  return t('brokers.commission.tiersSummary', { count: schedule.length, example: example.toFixed(2) });
}

/** One commission tier as typed in the grid: strings, a percent rate in %. */
export interface TierRow { up_to: string; type: 'flat' | 'percent'; value: string; }

export function tiersFromSchedule(schedule: CommissionTier[] | null): TierRow[] {
  return (schedule ?? []).map(t => ({
    up_to: t.up_to != null ? String(t.up_to) : '',
    type: t.type,
    value: t.type === 'percent' ? String((t.value * 100).toFixed(5)).replace(/\.?0+$/, '') : String(t.value),
  }));
}

export function tiersToSchedule(rows: TierRow[]): CommissionTier[] {
  return rows.map(r => ({
    up_to: r.up_to.trim() === '' ? null : parseFloat(r.up_to),
    type: r.type,
    value: r.type === 'percent' ? parseFloat(r.value) / 100 : parseFloat(r.value),
  }));
}

/** A rate stored as a fraction, typed in % with 2 decimals; empty when unset (or 0, if `zeroIsEmpty`). */
export function fractionToPctField(rate: number | null, zeroIsEmpty = false): string {
  return rate == null || (zeroIsEmpty && rate === 0) ? '' : (rate * 100).toFixed(2);
}

/** The broker trading settings popup's fields, as typed (see useTradingSettingsEditor). */
export interface TradingSettingsForm {
  tiers: TierRow[];
  /** Sale commission in %; empty or 0 means the buy schedule applies to sales too. */
  saleRatePct: string;
  includeFeesInCump: boolean;
  /** Allowed products; none means every product is allowed. */
  allowedTickers: string[];
  fxMonthlyFree: string;
  fxAboveRatePct: string;
  fxWeekendRatePct: string;
}

export function tradingSettingsForm(broker: Broker): TradingSettingsForm {
  return {
    tiers: tiersFromSchedule(broker.commission_schedule),
    saleRatePct: fractionToPctField(broker.commission_sale_rate, true),
    includeFeesInCump: broker.include_fees_in_cump,
    allowedTickers: broker.allowed_tickers ?? [],
    fxMonthlyFree: broker.monthly_free_eur != null ? String(broker.monthly_free_eur) : '',
    fxAboveRatePct: fractionToPctField(broker.above_monthly_rate, true),
    fxWeekendRatePct: fractionToPctField(broker.weekend_rate),
  };
}

/** A blank field reads as null; anything else as the number typed (NaN when invalid, which
 *  the API refuses with an error shown in the popup). */
export const optionalNumber = (field: string): number | null => (field.trim() === '' ? null : parseFloat(field));
