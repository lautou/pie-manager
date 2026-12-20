// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The period returns must count calendar days in the user's own timezone, whatever it is: a
 * 'YYYY-MM-DD' date is a local day, never UTC midnight read back with local getters.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { DailySnapshot } from '../../types';
import { patrimoinePct, twrrPct } from './performance.utils';

const useTimeZone = (tz: string) => { vi.stubEnv('TZ', tz); };

const snap = (date: string, total_eur: number): DailySnapshot =>
  ({ id: 0, portfolio_id: 1, date, total_eur, offensive_eur: 0, defensive_eur: 0 });

describe('period returns across timezones', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('twrrPct starts 1M on the same day of the previous month west of UTC', () => {
    useTimeZone('America/New_York');
    const total = [
      { date: '2026-02-14', index: 100 },
      { date: '2026-02-15', index: 110 },
      { date: '2026-03-15', index: 121 },
    ];
    expect(twrrPct(total, '1M')).toBeCloseTo(10);
  });

  it('twrrPct measures YTD from 1 January of the last point\'s own year west of UTC', () => {
    useTimeZone('America/New_York');
    const total = [
      { date: '2025-06-01', index: 100 },
      { date: '2026-01-01', index: 120 },
      { date: '2026-01-02', index: 132 },
    ];
    expect(twrrPct(total, 'YTD')).toBeCloseTo(10);
  });

  it('patrimoinePct measures YTD from 1 January east of UTC, like twrrPct', () => {
    useTimeZone('Europe/Paris');
    const sorted = [snap('2025-12-31', 100), snap('2026-01-01', 200), snap('2026-03-15', 220)];
    expect(patrimoinePct(sorted, 'YTD')).toBeCloseTo(10);
  });
});
