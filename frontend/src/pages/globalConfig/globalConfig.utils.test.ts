// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import {
  formatScheduleSummary, fractionToPctField, optionalNumber, tiersFromSchedule, tiersToSchedule,
} from './globalConfig.utils';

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

describe('fractionToPctField', () => {
  it.each([
    [0.015, false, '1.50'],
    [0, false, '0.00'],
    [0, true, ''],
    [null, false, ''],
  ])('%s (zero empty: %s) reads "%s"', (rate, zeroIsEmpty, expected) => {
    expect(fractionToPctField(rate, zeroIsEmpty)).toBe(expected);
  });
});

describe('tiersFromSchedule / tiersToSchedule', () => {
  const schedule = [{ up_to: 500, type: 'flat' as const, value: 1.5 }, { up_to: null, type: 'percent' as const, value: 0.0012 }];
  const rows = [{ up_to: '500', type: 'flat' as const, value: '1.5' }, { up_to: '', type: 'percent' as const, value: '0.12' }];

  it('types a schedule as rows, a percent in %, and reads the rows back', () => {
    expect(tiersFromSchedule(schedule)).toEqual(rows);
    expect(tiersToSchedule(rows)).toEqual(schedule);
  });

  it('has no rows for no schedule', () => {
    expect(tiersFromSchedule(null)).toEqual([]);
  });
});

describe('optionalNumber', () => {
  it.each([['', null], ['  ', null], ['2.5', 2.5]])('"%s" reads %s', (field, expected) => {
    expect(optionalNumber(field)).toBe(expected);
  });
});
