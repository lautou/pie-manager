// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseLocalDate, periodDateRange, periodStart, scaleToDateRange, startOfToday } from './periods';

describe('parseLocalDate', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each(['America/New_York', 'Europe/Paris', 'Asia/Tokyo'])('reads YYYY-MM-DD as that local day in %s', (tz) => {
    vi.stubEnv('TZ', tz);
    expect(parseLocalDate('2026-03-15')).toEqual(new Date(2026, 2, 15));
  });
});

describe('startOfToday', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is today at local midnight', () => {
    vi.useFakeTimers({ now: new Date(2024, 5, 15, 14, 30) });
    expect(startOfToday()).toEqual(new Date(2024, 5, 15));
  });
});

describe('periodStart', () => {
  const ref = new Date(2024, 5, 15);
  it.each([
    ['1M', new Date(2024, 4, 15)],
    ['3M', new Date(2024, 2, 15)],
    ['1Y', new Date(2023, 5, 15)],
    ['YTD', new Date(2024, 0, 1)],
    ['5Y', new Date(2019, 5, 15)],
    ['10Y', new Date(2014, 5, 15)],
  ] as const)('%s counts back from the reference date', (period, expected) => {
    expect(periodStart(period, ref)).toEqual(expected);
  });
  it('MAX has no start', () => {
    expect(periodStart('MAX', ref)).toBeNull();
  });
});

describe('periodDateRange', () => {
  const end = new Date(2024, 5, 15);
  it('runs from the period start to the given end', () => {
    expect(periodDateRange('3M', end)).toEqual([new Date(2024, 2, 15), end]);
  });
  it('MAX has no range', () => {
    expect(periodDateRange('MAX', end)).toBeUndefined();
  });
});

describe('scaleToDateRange', () => {
  afterEach(() => { vi.useRealTimers(); });
  it.each([
    ['1M', new Date(2024, 4, 15)],
    ['1Y', new Date(2023, 5, 15)],
    ['YTD', new Date(2024, 0, 1)],
  ] as const)('%s ends today at midnight', (scale, start) => {
    vi.useFakeTimers({ now: new Date(2024, 5, 15, 14, 30) });
    expect(scaleToDateRange(scale)).toEqual({ x: [start, new Date(2024, 5, 15)] });
  });
  it('MAX has no range', () => {
    expect(scaleToDateRange('MAX')).toBeUndefined();
  });
});
