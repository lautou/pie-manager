// SPDX-License-Identifier: AGPL-3.0-or-later
/** Switches a broker row's inline editor to a tab, loading that tab's fields from the broker.
 *  Shared by the row's action buttons and the editor's own tab buttons. */
import type { Broker } from '../../types';
import type { useCommissionEditor } from '../../hooks/useCommissionEditor';

export type CommissionEditor = ReturnType<typeof useCommissionEditor>;

export function startTickersEdit(editor: CommissionEditor, acc: Broker) {
  editor.setEditMode('tickers');
  editor.setSelectedTickers(acc.allowed_tickers ?? []);
  editor.setTickerFilterLeft('');
  editor.setTickerFilterRight('');
}

export function startFxEdit(editor: CommissionEditor, acc: Broker) {
  editor.setEditMode('fx');
  editor.setFxMonthlyFree(acc.monthly_free_eur != null ? String(acc.monthly_free_eur) : '');
  editor.setFxAboveRate(acc.above_monthly_rate > 0 ? String((acc.above_monthly_rate * 100).toFixed(2)) : '');
  editor.setFxWeekendRate(acc.weekend_rate != null ? String((acc.weekend_rate * 100).toFixed(2)) : '');
}
