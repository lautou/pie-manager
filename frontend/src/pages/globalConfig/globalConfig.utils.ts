// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TFunction } from 'i18next';
import type { CommissionTier } from '../../types';
import { computeCommission } from '../../utils/commission';

/** One-line summary of a broker's buy commission schedule, shown in the brokers table. */
export function formatScheduleSummary(schedule: CommissionTier[] | null, t: TFunction): string {
  if (!schedule || schedule.length === 0) return '—';
  if (schedule.length === 1 && schedule[0].type === 'flat') return t('brokers.commission.flatSummary', { amount: schedule[0].value.toFixed(2) });
  const example = computeCommission(700, schedule);
  return t('brokers.commission.tiersSummary', { count: schedule.length, example: example.toFixed(2) });
}
