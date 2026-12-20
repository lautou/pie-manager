// SPDX-License-Identifier: AGPL-3.0-or-later
// State of the broker popup (pages/globalConfig/BrokerModal.tsx): one popup creates or edits a
// broker, its General tab and its trading settings tabs (commission, allowed products, FX).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCreateBroker, useUpdateBroker } from '../api/queries';
import type { BrokerSaveBody } from '../api/brokers';
import type { Broker, Product, User } from '../types';
import { extractApiErrorMessage } from '../utils/errors';
import { compareText } from '../utils/compare';
import {
  brokerEditorForm, optionalNumber, parseCurrencyList, tiersToSchedule, type BrokerEditorForm,
} from '../pages/globalConfig/globalConfig.utils';

export type BrokerTab = 'general' | 'commission' | 'tickers' | 'fx';
type Field = keyof BrokerEditorForm;

/** The fields each tab shows, in tab order. */
const TAB_FIELDS: Record<BrokerTab, Field[]> = {
  general: ['name', 'currency', 'cash_currencies', 'color', 'is_cto', 'default_fee_tickers', 'portfolio_ids'],
  commission: ['tiers', 'saleRatePct', 'includeFeesInCump'],
  tickers: ['allowedTickers'],
  fx: ['fxMonthlyFree', 'fxAboveRatePct', 'fxWeekendRatePct'],
};
const TABS = Object.keys(TAB_FIELDS) as BrokerTab[];
const ALL_FIELDS = TABS.flatMap(tb => TAB_FIELDS[tb]);

/** Whether `key` differs between the two forms. */
const differs = (a: BrokerEditorForm, b: BrokerEditorForm, key: Field) =>
  JSON.stringify(a[key]) !== JSON.stringify(b[key]);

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

/** Each field's entry in the saved body (api/brokers.ts's BrokerSaveBody). */
const TO_API: Record<Field, [keyof BrokerSaveBody, (f: BrokerEditorForm) => unknown]> = {
  name: ['name', f => f.name.trim()],
  currency: ['currency', f => f.currency],
  cash_currencies: ['cash_currencies', f => parseCurrencyList(f.cash_currencies)],
  color: ['color', f => f.color],
  is_cto: ['is_cto', f => f.is_cto],
  default_fee_tickers: ['default_fee_tickers', f => f.default_fee_tickers],
  portfolio_ids: ['portfolio_ids', f => f.portfolio_ids],
  tiers: ['commission_schedule', f => tiersToSchedule(f.tiers)],
  saleRatePct: ['commission_sale_rate', f => pctToFraction(f.saleRatePct) ?? 0],
  includeFeesInCump: ['include_fees_in_cump', f => f.includeFeesInCump],
  // An empty list lifts the restriction (null), like a broker that never had one.
  allowedTickers: ['allowed_tickers', f => f.allowedTickers.length ? f.allowedTickers : null],
  fxMonthlyFree: ['monthly_free_eur', f => optionalNumber(f.fxMonthlyFree)],
  fxAboveRatePct: ['above_monthly_rate', f => pctToFraction(f.fxAboveRatePct) ?? 0],
  fxWeekendRatePct: ['weekend_rate', f => pctToFraction(f.fxWeekendRatePct)],
};

/** The saved body of `fields`. */
const toApi = (f: BrokerEditorForm, fields: Field[]): Partial<BrokerSaveBody> =>
  Object.fromEntries(fields.map(k => [TO_API[k][0], TO_API[k][1](f)]));

/** The tab showing each saved body field. */
const API_FIELD_TAB: Record<string, BrokerTab> = Object.fromEntries(
  TABS.flatMap(tb => TAB_FIELDS[tb].map(k => [TO_API[k][0], tb])));

/** The tab of the field the API refused. A validation error (422) names it (`loc`: ['body',
 *  field, ...]); every coded refusal (400: a wallet still in use, an unknown fee product, an
 *  account still holding transactions...) concerns the General tab. */
function failingTab(err: unknown): BrokerTab {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  const loc = Array.isArray(detail) ? (detail[0] as { loc?: unknown[] } | undefined)?.loc : undefined;
  return API_FIELD_TAB[String(loc?.[1])] ?? 'general';
}

/**
 * A broker's popup, new or existing. Every tab is loaded when it opens, so switching tabs keeps
 * what was typed. Save sends one request: a new broker with all its fields, or only the fields
 * an existing one changed, saved all or none by the API. It closes the popup once saved; a
 * refusal keeps it open on the failing field's tab with the API's message, nothing saved.
 */
export function useBrokerEditor(allProducts: Product[], portfolios: User[]) {
  const { t } = useTranslation();
  // Each request refreshes what it affects (see api/brokers.ts).
  const createBroker = useCreateBroker();
  const updateBroker = useUpdateBroker();

  const [brokerId, setBrokerId] = useState<number | null>(null);
  const [initial, setInitial] = useState<BrokerEditorForm | null>(null);
  const [form, setForm] = useState<BrokerEditorForm | null>(null);
  const [tab, setTab] = useState<BrokerTab>('general');
  const [tickerFilterLeft, setTickerFilterLeft] = useState('');
  const [tickerFilterRight, setTickerFilterRight] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  /** Opens the popup on `broker`, or on a new broker (in every portfolio) when null. */
  const open = (broker: Broker | null) => {
    const loaded = brokerEditorForm(broker, portfolios.map(p => p.id));
    setBrokerId(broker?.id ?? null); setInitial(loaded); setForm(loaded); setTab('general');
    setTickerFilterLeft(''); setTickerFilterRight(''); setError('');
  };
  const close = () => { setInitial(null); setForm(null); };
  // Only called from the popup, which renders its fields only while it is open.
  const update = (changes: Partial<BrokerEditorForm>) => setForm(f => ({ ...f!, ...changes }));

  const allowed = form?.allowedTickers ?? [];
  const tickersAvailable = matching(allProducts.filter(p => !allowed.includes(p.ticker)), tickerFilterLeft);
  const tickersAllowed = matching(allProducts.filter(p => allowed.includes(p.ticker)), tickerFilterRight);
  const tickersUnknown = allowed.filter(tk => !allProducts.some(p => p.ticker === tk));
  const setAllowedTickers = (allowedTickers: string[]) => update({ allowedTickers });
  /** The tabs holding a change not saved yet. */
  const changedTabs = form ? TABS.filter(tb => TAB_FIELDS[tb].some(k => differs(form, initial!, k))) : [];

  const save = async () => {
    // The Save button only renders while the popup is open.
    const f = form!;
    if (!f.name.trim()) { setError(t('pools.nameRequired')); setTab('general'); return; }
    const changed = ALL_FIELDS.filter(k => differs(f, initial!, k));
    setError(''); setSaving(true);
    try {
      if (brokerId === null) await createBroker(toApi(f, ALL_FIELDS) as BrokerSaveBody);
      else if (changed.length) await updateBroker(brokerId, toApi(f, changed));
      close();
    } catch (e) {
      setError(extractApiErrorMessage(e, t('error.saveFailed'))); setTab(failingTab(e));
    } finally {
      setSaving(false);
    }
  };

  return {
    isOpen: form !== null, isNew: brokerId === null, savedName: initial?.name ?? '',
    form, update, tab, setTab, changedTabs, error, saving, open, close, save,
    tickerFilterLeft, setTickerFilterLeft, tickerFilterRight, setTickerFilterRight,
    tickersAvailable, tickersAllowed, tickersUnknown, setAllowedTickers,
  };
}

export type BrokerEditor = ReturnType<typeof useBrokerEditor>;
