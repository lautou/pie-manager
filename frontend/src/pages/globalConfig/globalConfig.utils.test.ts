// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import { formatScheduleSummary } from './globalConfig.utils';

const t = ((key: string, opts?: Record<string, unknown>) => `${key}:${JSON.stringify(opts ?? {})}`) as unknown as TFunction;

describe('formatScheduleSummary', () => {
  it('shows a dash for no schedule or an empty one', () => {
    expect(formatScheduleSummary(null, t)).toBe('—');
    expect(formatScheduleSummary([], t)).toBe('—');
  });

  it('summarises a single flat tier by its amount', () => {
    expect(formatScheduleSummary([{ up_to: null, type: 'flat', value: 2 }], t))
      .toBe('brokers.commission.flatSummary:{"amount":"2.00"}');
  });

  it('summarises a tiered schedule with the commission on a 700 EUR example', () => {
    const schedule = [
      { up_to: 500, type: 'flat' as const, value: 1 },
      { up_to: null, type: 'percent' as const, value: 0.001 },
    ];
    expect(formatScheduleSummary(schedule, t))
      .toBe('brokers.commission.tiersSummary:{"count":2,"example":"0.70"}');
  });

  it('treats a single percent tier as a tiered schedule', () => {
    expect(formatScheduleSummary([{ up_to: null, type: 'percent', value: 0.01 }], t))
      .toBe('brokers.commission.tiersSummary:{"count":1,"example":"7.00"}');
  });
});
