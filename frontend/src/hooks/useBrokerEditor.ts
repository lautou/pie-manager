// SPDX-License-Identifier: AGPL-3.0-or-later
// State of the broker popup (pages/globalConfig/BrokerModal.tsx): one popup creates or edits a
// broker, its General tab and its trading settings tabs (commission, allowed products, FX).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCreateBroker, useUpdateAllowedTickers, useUpdateBroker, useUpdateBrokerDefaultFees,
  useUpdateBrokerPortfolios, useUpdateCommissionSaleRate, useUpdateCommissionSchedule,
  useUpdateFXCommission, useUpdateIncludeFeesInCump,
} from '../api/queries';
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

/** Whether any of `keys` differs between the two forms. */
const differs = (a: BrokerEditorForm, b: BrokerEditorForm, keys: Field[]) =>
  keys.some(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

/** `into`, with `keys` copied from `from`. */
const withFields = (into: BrokerEditorForm, from: BrokerEditorForm, keys: Field[]): BrokerEditorForm =>
  ({ ...into, ...Object.fromEntries(keys.map(k => [k, from[k]])) });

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

/** One request of a save: the tab and fields it saves, how, and the message shown when the API
 *  gives none. */
interface SaveStep {
  tab: BrokerTab;
  keys: Field[];
  fallbackKey: string;
  send: (id: number, f: BrokerEditorForm) => Promise<unknown>;
}

/** The General tab's fields creating a broker saves; the default fees have their own endpoint. */
const CREATE_FIELDS: Field[] = ['name', 'currency', 'cash_currencies', 'color', 'is_cto', 'portfolio_ids'];

/**
 * A broker's popup, new or existing. Every tab is loaded when it opens, so switching tabs keeps
 * what was typed. Save sends only what changed, one request per endpoint in tab order (a new
 * broker is created first), and closes the popup once all succeeded. A failure keeps it open on
 * the failing tab with the API's message; what was saved before it counts as saved, so saving
 * again only retries the rest and never creates the broker twice.
 */
export function useBrokerEditor(allProducts: Product[], portfolios: User[]) {
  const { t } = useTranslation();
  // Each request refreshes what it affects (see api/brokers.ts).
  const createBroker = useCreateBroker();
  const updateBroker = useUpdateBroker();
  const updatePortfolios = useUpdateBrokerPortfolios();
  const updateDefaultFees = useUpdateBrokerDefaultFees();
  const putCommissionSchedule = useUpdateCommissionSchedule();
  const putCommissionSaleRate = useUpdateCommissionSaleRate();
  const putIncludeFeesInCump = useUpdateIncludeFeesInCump();
  const putAllowedTickers = useUpdateAllowedTickers();
  const putFXCommission = useUpdateFXCommission();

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
  const changedTabs = form ? TABS.filter(tb => differs(form, initial!, TAB_FIELDS[tb])) : [];

  const steps: SaveStep[] = [
    // Changing the currencies is refused (400) while a removed wallet still holds cash or
    // transactions use it.
    { tab: 'general', keys: ['name', 'currency', 'cash_currencies', 'color', 'is_cto'], fallbackKey: 'error.saveFailed',
      send: (id, f) => updateBroker(id, {
        name: f.name.trim(), currency: f.currency, cash_currencies: parseCurrencyList(f.cash_currencies),
        color: f.color, is_cto: f.is_cto,
      }) },
    { tab: 'general', keys: ['default_fee_tickers'], fallbackKey: 'error.saveFailed',
      send: (id, f) => updateDefaultFees(id, f.default_fee_tickers) },
    { tab: 'general', keys: ['portfolio_ids'], fallbackKey: 'error.saveFailed',
      send: (id, f) => updatePortfolios(id, f.portfolio_ids) },
    { tab: 'commission', keys: ['tiers'], fallbackKey: 'brokers.commission.invalidValue',
      send: (id, f) => putCommissionSchedule(id, tiersToSchedule(f.tiers)) },
    { tab: 'commission', keys: ['saleRatePct'], fallbackKey: 'brokers.commission.saleRateError',
      send: (id, f) => putCommissionSaleRate(id, pctToFraction(f.saleRatePct) ?? 0) },
    { tab: 'commission', keys: ['includeFeesInCump'], fallbackKey: 'brokers.commission.cumpError',
      send: (id, f) => putIncludeFeesInCump(id, f.includeFeesInCump) },
    { tab: 'tickers', keys: ['allowedTickers'], fallbackKey: 'brokers.commission.invalidValue',
      send: (id, f) => putAllowedTickers(id, f.allowedTickers.length ? f.allowedTickers : null) },
    { tab: 'fx', keys: ['fxMonthlyFree', 'fxAboveRatePct', 'fxWeekendRatePct'], fallbackKey: 'brokers.commission.invalidValue',
      send: (id, f) => putFXCommission(id, {
        monthly_free_eur: optionalNumber(f.fxMonthlyFree),
        above_monthly_rate: pctToFraction(f.fxAboveRatePct) ?? 0,
        weekend_rate: pctToFraction(f.fxWeekendRatePct),
      }) },
  ];

  const save = async () => {
    // The Save button only renders while the popup is open.
    const f = form!;
    if (!f.name.trim()) { setError(t('pools.nameRequired')); setTab('general'); return; }
    let saved = initial!;
    let id = brokerId;
    /** Runs one request; on success its fields count as saved, on failure its tab shows why. */
    const run = async ({ tab: stepTab, keys, fallbackKey }: Omit<SaveStep, 'send'>, send: () => Promise<unknown>) => {
      try {
        await send();
      } catch (e) {
        setError(extractApiErrorMessage(e, t(fallbackKey))); setTab(stepTab);
        return false;
      }
      saved = withFields(saved, f, keys); setInitial(saved);
      return true;
    };
    setError(''); setSaving(true);
    const createStep = { tab: 'general' as const, keys: CREATE_FIELDS, fallbackKey: 'error.saveFailed' };
    let ok = id !== null || await run(createStep, async () => {
      const created = await createBroker({
        name: f.name.trim(), currency: f.currency, cash_currencies: parseCurrencyList(f.cash_currencies),
        color: f.color, is_cto: f.is_cto, portfolio_ids: f.portfolio_ids,
      });
      id = created.id; setBrokerId(id);
    });
    for (const step of steps) {
      if (!ok) break;
      if (differs(f, saved, step.keys)) ok = await run(step, () => step.send(id!, f));
    }
    setSaving(false);
    if (ok) close();
  };

  return {
    isOpen: form !== null, isNew: brokerId === null, savedName: initial?.name ?? '',
    form, update, tab, setTab, changedTabs, error, saving, open, close, save,
    tickerFilterLeft, setTickerFilterLeft, tickerFilterRight, setTickerFilterRight,
    tickersAvailable, tickersAllowed, tickersUnknown, setAllowedTickers,
  };
}

export type BrokerEditor = ReturnType<typeof useBrokerEditor>;
