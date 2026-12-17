// SPDX-License-Identifier: AGPL-3.0-or-later
// Extracted from CommissionManager (pages/globalConfig/CommissionManager.tsx) — see useBrokerCrud.ts's own header
// comment for the full extraction rationale. This hook owns the per-row commission-tier /
// allowed-tickers / FX-commission editing state (the `editingId`/`editMode` mini state
// machine), independent of the sibling broker CRUD modal state.
import { useState } from 'react';
import { useUpdateAllowedTickers, useUpdateCommissionSchedule, useUpdateFXCommission } from '../api/queries';
import type { CommissionTier, Product } from '../types';
import { extractApiErrorMessage } from '../utils/errors';
import i18n from '../i18n';
import { compareText } from '../utils/compare';

export type CommissionEditMode = 'commission' | 'tickers' | 'fx';

interface TierRow { up_to: string; type: 'flat' | 'percent'; value: string; }

export function useCommissionEditor(allProducts: Product[]) {
  // Each save refreshes the broker list itself.
  const putCommissionSchedule = useUpdateCommissionSchedule();
  const putAllowedTickers = useUpdateAllowedTickers();
  const putFXCommission = useUpdateFXCommission();

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editMode, setEditMode] = useState<CommissionEditMode>('commission');
  const [selectedTickers, setSelectedTickers] = useState<string[]>([]);
  const [tickerFilterLeft, setTickerFilterLeft] = useState('');
  const [tickerFilterRight, setTickerFilterRight] = useState('');
  const [fxMonthlyFree, setFxMonthlyFree] = useState<string>('');
  const [fxAboveRate, setFxAboveRate] = useState<string>('');
  const [fxWeekendRate, setFxWeekendRate] = useState<string>('');
  const [tiers, setTiers] = useState<TierRow[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Transfer list derived state (computed once per render, used in the tickers panel)
  const tickersAvailable = allProducts
    .filter(p => !selectedTickers.includes(p.ticker))
    .filter(p => !tickerFilterLeft || p.ticker.includes(tickerFilterLeft.toUpperCase()) || p.name.toLowerCase().includes(tickerFilterLeft.toLowerCase()))
    .sort((a, b) => compareText(a.ticker, b.ticker));
  const tickersAllowed = allProducts
    .filter(p => selectedTickers.includes(p.ticker))
    .filter(p => !tickerFilterRight || p.ticker.includes(tickerFilterRight.toUpperCase()) || p.name.toLowerCase().includes(tickerFilterRight.toLowerCase()))
    .sort((a, b) => compareText(a.ticker, b.ticker));
  const tickersUnknown = selectedTickers.filter(t => !allProducts.find(p => p.ticker === t));
  const addTicker = (t: string) => setSelectedTickers(s => [...s, t]);
  const removeTicker = (t: string) => setSelectedTickers(s => s.filter(x => x !== t));

  const tiersFromSchedule = (schedule: CommissionTier[] | null): TierRow[] =>
    (schedule ?? []).map(t => ({
      up_to: t.up_to != null ? String(t.up_to) : '',
      type: t.type,
      value: t.type === 'percent' ? String((t.value * 100).toFixed(5)).replace(/\.?0+$/, '') : String(t.value),
    }));

  const tiersToSchedule = (rows: TierRow[]): CommissionTier[] =>
    rows.map(r => ({
      up_to: r.up_to.trim() === '' ? null : parseFloat(r.up_to),
      type: r.type,
      value: r.type === 'percent' ? parseFloat(r.value) / 100 : parseFloat(r.value),
    }));

  const openEditCommission = (id: number, schedule: CommissionTier[] | null) => {
    setEditingId(id); setEditMode('commission'); setTiers(tiersFromSchedule(schedule)); setError('');
  };

  const handleSave = async () => {
    // Its Save button only renders in the row being edited (CommissionManager shows the editor
    // for editingId === acc.id), so editingId is set here.
    const id = editingId!;
    setError(''); setSaving(true);
    try {
      if (editMode === 'commission') {
        await putCommissionSchedule(id, tiersToSchedule(tiers));
      } else if (editMode === 'tickers') {
        await putAllowedTickers(id, selectedTickers.length ? selectedTickers : null);
      } else {
        const monthly = fxMonthlyFree.trim() === '' ? null : parseFloat(fxMonthlyFree);
        await putFXCommission(id, { monthly_free_eur: monthly, above_monthly_rate: parseFloat(fxAboveRate) || 0, weekend_rate: fxWeekendRate.trim() === '' ? null : parseFloat(fxWeekendRate) });
      }
      setEditingId(null);
    } catch (e) {
      setError(extractApiErrorMessage(e, i18n.t('brokers.commission.invalidValue')));
    } finally { setSaving(false); }
  };

  return {
    editingId, setEditingId, editMode, setEditMode,
    selectedTickers, setSelectedTickers, tickerFilterLeft, setTickerFilterLeft,
    tickerFilterRight, setTickerFilterRight,
    fxMonthlyFree, setFxMonthlyFree, fxAboveRate, setFxAboveRate, fxWeekendRate, setFxWeekendRate,
    tiers, setTiers, error, saving,
    tickersAvailable, tickersAllowed, tickersUnknown, addTicker, removeTicker,
    tiersFromSchedule, openEditCommission, handleSave,
  };
}
