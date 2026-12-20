// SPDX-License-Identifier: AGPL-3.0-or-later
// State of the broker trading settings popup (pages/globalConfig/TradingSettingsModal.tsx), kept
// apart from the broker create/edit popup (useBrokerCrud.ts): those settings are saved through
// their own endpoints.
import { useState } from 'react';
import {
  useUpdateAllowedTickers, useUpdateCommissionSaleRate, useUpdateCommissionSchedule,
  useUpdateFXCommission, useUpdateIncludeFeesInCump,
} from '../api/queries';
import type { Broker, Product } from '../types';
import { extractApiErrorMessage } from '../utils/errors';
import i18n from '../i18n';
import { compareText } from '../utils/compare';
import {
  optionalNumber, tiersToSchedule, tradingSettingsForm, type TradingSettingsForm,
} from '../pages/globalConfig/globalConfig.utils';

/** The products matching a filter (ticker or name, any case), sorted by ticker. */
const matching = (products: Product[], filter: string) =>
  products
    .filter(p => !filter || p.ticker.includes(filter.toUpperCase()) || p.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => compareText(a.ticker, b.ticker));

/** A rate typed in %, as the fraction the API stores (an empty field is null). */
const pctToFraction = (field: string) => {
  const pct = optionalNumber(field);
  return pct === null ? null : pct / 100;
};

/**
 * One broker's trading settings, edited together: commission tiers, sale rate, fees in the
 * average cost, allowed products and FX commission. Every tab is loaded when the popup opens,
 * so switching tabs keeps what was typed; Save sends only the settings that changed, one request
 * each, and closes the popup once all succeeded. A failure keeps it open with the API's message
 * (sending again is safe: each request sets a value).
 */
export function useTradingSettingsEditor(allProducts: Product[]) {
  // Each save refreshes the broker list itself.
  const putCommissionSchedule = useUpdateCommissionSchedule();
  const putCommissionSaleRate = useUpdateCommissionSaleRate();
  const putIncludeFeesInCump = useUpdateIncludeFeesInCump();
  const putAllowedTickers = useUpdateAllowedTickers();
  const putFXCommission = useUpdateFXCommission();

  const [broker, setBroker] = useState<Broker | null>(null);
  const [initial, setInitial] = useState<TradingSettingsForm | null>(null);
  const [form, setForm] = useState<TradingSettingsForm | null>(null);
  const [tickerFilterLeft, setTickerFilterLeft] = useState('');
  const [tickerFilterRight, setTickerFilterRight] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const open = (b: Broker) => {
    const loaded = tradingSettingsForm(b);
    setBroker(b); setInitial(loaded); setForm(loaded);
    setTickerFilterLeft(''); setTickerFilterRight(''); setError('');
  };
  const close = () => { setBroker(null); setInitial(null); setForm(null); };
  // Only called from the popup, which renders its fields only while a broker is open.
  const update = (changes: Partial<TradingSettingsForm>) => setForm(f => ({ ...f!, ...changes }));

  const allowed = form?.allowedTickers ?? [];
  const tickersAvailable = matching(allProducts.filter(p => !allowed.includes(p.ticker)), tickerFilterLeft);
  const tickersAllowed = matching(allProducts.filter(p => allowed.includes(p.ticker)), tickerFilterRight);
  const tickersUnknown = allowed.filter(t => !allProducts.some(p => p.ticker === t));
  const setAllowedTickers = (allowedTickers: string[]) => update({ allowedTickers });

  const save = async () => {
    // The Save button only renders while a broker is open.
    const id = broker!.id;
    const f = form!;
    const changed = (...keys: (keyof TradingSettingsForm)[]) =>
      keys.some(k => JSON.stringify(f[k]) !== JSON.stringify(initial![k]));
    // Each changed setting: its request, and the message shown when the API gives none.
    const requests: [() => Promise<unknown>, string][] = [];
    if (changed('tiers')) {
      requests.push([() => putCommissionSchedule(id, tiersToSchedule(f.tiers)), 'brokers.commission.invalidValue']);
    }
    if (changed('saleRatePct')) {
      requests.push([() => putCommissionSaleRate(id, pctToFraction(f.saleRatePct) ?? 0), 'brokers.commission.saleRateError']);
    }
    if (changed('includeFeesInCump')) {
      requests.push([() => putIncludeFeesInCump(id, f.includeFeesInCump), 'brokers.commission.cumpError']);
    }
    if (changed('allowedTickers')) {
      requests.push([() => putAllowedTickers(id, f.allowedTickers.length ? f.allowedTickers : null), 'brokers.commission.invalidValue']);
    }
    if (changed('fxMonthlyFree', 'fxAboveRatePct', 'fxWeekendRatePct')) {
      requests.push([() => putFXCommission(id, {
        monthly_free_eur: optionalNumber(f.fxMonthlyFree),
        above_monthly_rate: pctToFraction(f.fxAboveRatePct) ?? 0,
        weekend_rate: pctToFraction(f.fxWeekendRatePct),
      }), 'brokers.commission.invalidValue']);
    }
    setError(''); setSaving(true);
    for (const [send, fallback] of requests) {
      try {
        await send();
      } catch (e) {
        setError(extractApiErrorMessage(e, i18n.t(fallback)));
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    close();
  };

  return {
    broker, form, update, error, saving, open, close, save,
    tickerFilterLeft, setTickerFilterLeft, tickerFilterRight, setTickerFilterRight,
    tickersAvailable, tickersAllowed, tickersUnknown, setAllowedTickers,
  };
}

export type TradingSettingsEditor = ReturnType<typeof useTradingSettingsEditor>;
