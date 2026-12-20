// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from 'i18next';
import type { Broker, CommissionTier } from '../../types';
import { computeCommission } from '../../utils/commission';
import { formatEUR, formatWholeEUR } from '../../utils/format';

/** The trade amount the tiered commission summary gives an example for. */
const EXAMPLE_TRADE_EUR = 700;
import { DEFAULT_ENTITY_COLOR } from '../../theme/chartPalette';

/** One-line summary of a broker's buy commission schedule, shown in the brokers table. */
export function formatScheduleSummary(schedule: CommissionTier[] | null, t: TFunction): string {
  if (!schedule || schedule.length === 0) return '—';
  if (schedule.length === 1 && schedule[0].type === 'flat') return t('brokers.commission.flatSummary', { amount: formatEUR(schedule[0].value) });
  return t('brokers.commission.tiersSummary', {
    count: schedule.length,
    base: formatWholeEUR(EXAMPLE_TRADE_EUR),
    example: formatEUR(computeCommission(EXAMPLE_TRADE_EUR, schedule)),
  });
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

/** The broker popup's trading settings fields, as typed (see hooks/useBrokerEditor.ts). */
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

/** The broker fields the trading settings come from. */
type TradingSettings = Pick<Broker,
  'commission_schedule' | 'commission_sale_rate' | 'include_fees_in_cump' | 'allowed_tickers'
  | 'monthly_free_eur' | 'above_monthly_rate' | 'weekend_rate'>;

/** A new broker's trading settings, as the backend creates it (backend/app/models/broker.py). */
const NEW_BROKER_TRADING_SETTINGS: TradingSettings = {
  commission_schedule: null, commission_sale_rate: 0, include_fees_in_cump: true, allowed_tickers: null,
  monthly_free_eur: null, above_monthly_rate: 0, weekend_rate: null,
};

export function tradingSettingsForm(broker: TradingSettings): TradingSettingsForm {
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

// "usd, gbp;CHF" → ['USD', 'GBP', 'CHF']: the backend validates each code and dedupes.
export const parseCurrencyList = (text: string): string[] =>
  text.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);

/** The broker popup's General tab, as typed. */
export interface BrokerGeneralForm {
  name: string;
  currency: string;
  /** Other currencies held in cash, typed as a list of codes ("USD, GBP"), issue #186. */
  cash_currencies: string;
  color: string;
  is_cto: boolean;
  portfolio_ids: number[];
  /** Fee products offered as empty fee lines on a new trade for this broker (issue #173). */
  default_fee_tickers: string[];
}

/** Every field of the broker popup: its General tab and its trading settings tabs. */
export type BrokerEditorForm = BrokerGeneralForm & TradingSettingsForm;

/** The popup's fields for `broker`, or for a new one (attached to `allPortfolioIds`). */
export function brokerEditorForm(broker: Broker | null, allPortfolioIds: number[]): BrokerEditorForm {
  const general: BrokerGeneralForm = broker
    ? {
        name: broker.name, currency: broker.currency ?? 'EUR',
        cash_currencies: (broker.cash_currencies ?? []).join(', '), color: broker.color ?? DEFAULT_ENTITY_COLOR,
        is_cto: broker.is_cto, portfolio_ids: broker.portfolio_ids, default_fee_tickers: broker.default_fee_tickers ?? [],
      }
    : {
        name: '', currency: 'EUR', cash_currencies: '', color: DEFAULT_ENTITY_COLOR, is_cto: false,
        portfolio_ids: allPortfolioIds, default_fee_tickers: [],
      };
  return { ...general, ...tradingSettingsForm(broker ?? NEW_BROKER_TRADING_SETTINGS) };
}

/** Props of a broker popup tab's fields. */
export interface BrokerFormProps {
  form: BrokerEditorForm;
  update: (changes: Partial<BrokerEditorForm>) => void;
}

/** `list` with `item` added, or removed when already there. */
export const toggled = <T,>(list: T[], item: T): T[] =>
  list.includes(item) ? list.filter(x => x !== item) : [...list, item];
