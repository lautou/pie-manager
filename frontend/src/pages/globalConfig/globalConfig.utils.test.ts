// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import {
  brokerEditorForm, formatScheduleSummary, fractionToPctField, optionalNumber, parseCurrencyList,
  tiersFromSchedule, tiersToSchedule, toggled,
} from './globalConfig.utils';
import { DEFAULT_ENTITY_COLOR } from '../../theme/chartPalette';
import type { Broker } from '../../types';

// Intl separates French figures with no-break spaces: compare on plain spaces.
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

const t = ((key: string, opts?: Record<string, unknown>) => `${key}:${JSON.stringify(opts ?? {})}`) as unknown as TFunction;

describe('formatScheduleSummary', () => {
  it('shows a dash for no schedule or an empty one', () => {
    expect(formatScheduleSummary(null, t)).toBe('—');
    expect(formatScheduleSummary([], t)).toBe('—');
  });

  it('summarises a single flat tier by its amount', () => {
    expect(plain(formatScheduleSummary([{ up_to: null, type: 'flat', value: 2 }], t)))
      .toBe('brokers.commission.flatSummary:{"amount":"2,00 €"}');
  });

  it('summarises a tiered schedule with the commission on a 700 EUR example', () => {
    const schedule = [
      { up_to: 500, type: 'flat' as const, value: 1 },
      { up_to: null, type: 'percent' as const, value: 0.001 },
    ];
    expect(plain(formatScheduleSummary(schedule, t)))
      .toBe('brokers.commission.tiersSummary:{"count":2,"base":"700 €","example":"0,70 €"}');
  });

  it('treats a single percent tier as a tiered schedule', () => {
    expect(plain(formatScheduleSummary([{ up_to: null, type: 'percent', value: 0.01 }], t)))
      .toBe('brokers.commission.tiersSummary:{"count":1,"base":"700 €","example":"7,00 €"}');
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

describe('parseCurrencyList', () => {
  it('splits on spaces, commas and semicolons, in uppercase, dropping blanks', () => {
    expect(parseCurrencyList(' usd, gbp;CHF  ')).toEqual(['USD', 'GBP', 'CHF']);
    expect(parseCurrencyList('')).toEqual([]);
  });
});

describe('toggled', () => {
  it('adds a missing item and removes a present one', () => {
    expect(toggled([1, 2], 3)).toEqual([1, 2, 3]);
    expect(toggled([1, 2], 1)).toEqual([2]);
  });
});

describe('brokerEditorForm', () => {
  it('a new broker: blank, in EUR, default colour, every portfolio, backend default settings', () => {
    expect(brokerEditorForm(null, [1, 2])).toEqual({
      name: '', currency: 'EUR', cash_currencies: '', color: DEFAULT_ENTITY_COLOR, is_cto: false,
      portfolio_ids: [1, 2], default_fee_tickers: [],
      tiers: [], saleRatePct: '', includeFeesInCump: true, allowedTickers: [],
      fxMonthlyFree: '', fxAboveRatePct: '', fxWeekendRatePct: '',
    });
  });

  it('an existing broker: its own fields, its missing ones falling back to the defaults', () => {
    const broker = {
      id: 3, name: 'Alpha', currency: null, cash_currencies: ['USD', 'GBP'], color: null, is_cto: true,
      portfolio_ids: [2], default_fee_tickers: null, commission_schedule: null, commission_sale_rate: 0.004,
      include_fees_in_cump: false, allowed_tickers: ['XYZ'], monthly_free_eur: 500, above_monthly_rate: 0.01,
      weekend_rate: null,
    } as unknown as Broker;
    expect(brokerEditorForm(broker, [1, 2])).toMatchObject({
      name: 'Alpha', currency: 'EUR', cash_currencies: 'USD, GBP', color: DEFAULT_ENTITY_COLOR, is_cto: true,
      portfolio_ids: [2], default_fee_tickers: [], saleRatePct: '0.40', includeFeesInCump: false,
      allowedTickers: ['XYZ'], fxMonthlyFree: '500',
    });
  });
});
