// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi } from 'vitest';
import type { Dashboard, Holding, PoolDashboard } from '../../types';

vi.mock('../../utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/format')>()),
  localDateStr: () => '2026-03-31',
  formatPct1: (val: number) => `${val.toFixed(1)} %`,
}));

import { DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';
import { ui } from '../../theme/uiColors';
import {
  buildDonutData,
  buildTreemapData,
  daysSince,
  gapColor,
  isActivePool,
  isPriceStale,
  poolNameFromDonutLabel,
  poolPositionsSorted,
  signColor,
  signPrefix,
  strategySharePct,
  unrealizedPvPct,
} from './dashboard.utils';

const pool = (over: Partial<PoolDashboard>): PoolDashboard => ({
  id: 1, name: 'Asie', strategy: 'Offensive', target_pct: 0.5,
  current_value_eur: 100, current_pct: 50, gap_pct: 0, color: null, ...over,
});

const holding = (over: Partial<Holding>): Holding => ({
  ticker: 'AAA', product_name: 'Product A', category: 'Actif', instrument_type: 'ETF',
  pool_id: 1, pool_name: 'Asie', quantity: 1, last_price: 10, last_price_date: null,
  last_price_source: 'yahoo', value_eur: 10, currency: 'EUR', ...over,
});

const dashboard = (over: Partial<Dashboard>): Dashboard => ({
  total_eur: 1200, invested_eur: 1000, offensive_eur: 600, defensive_eur: 400,
  pools: [], liquidity_eur: 200, last_updated: null, ...over,
});

describe('daysSince / isPriceStale', () => {
  it('counts calendar days from today', () => {
    expect(daysSince('2026-03-01')).toBe(30);
    expect(daysSince('2026-03-31')).toBe(0);
  });

  it('flags an empty history as stale', () => {
    expect(isPriceStale([])).toBe(true);
  });

  it('flags a latest price older than 30 days, not one exactly 30 days old', () => {
    expect(isPriceStale([{ date: '2026-02-28' }])).toBe(true);
    expect(isPriceStale([{ date: '2026-03-01' }])).toBe(false);
  });
});

describe('isActivePool', () => {
  it('hides an empty Legacy pool only', () => {
    expect(isActivePool(pool({ name: 'Legacy', current_value_eur: 0 }))).toBe(false);
    expect(isActivePool(pool({ name: 'Legacy', current_value_eur: 5 }))).toBe(true);
    expect(isActivePool(pool({ name: 'Asie', current_value_eur: 0 }))).toBe(true);
  });
});

describe('donut helpers', () => {
  it('labels each pool with its current share and round-trips the pool name', () => {
    const data = buildDonutData([pool({ name: 'Yen (JP)', current_pct: 12.34, current_value_eur: 42 })]);
    expect(data).toEqual([{ x: 'Yen (JP) (12.3 %)', y: 42 }]);
    expect(poolNameFromDonutLabel('Asie (50.0 %)')).toBe('Asie');
    expect(poolNameFromDonutLabel(undefined)).toBeUndefined();
  });
});

describe('buildTreemapData', () => {
  it('nests positive positions under positive pools with pct of invested assets', () => {
    const pools = [
      pool({ name: 'Asie', color: '#111111', current_value_eur: 300 }),
      pool({ id: 2, name: 'Yen', current_value_eur: 0 }),
    ];
    const holdings = [
      holding({ ticker: 'A1', value_eur: 250 }),
      holding({ ticker: 'A0', value_eur: 0 }),
      holding({ ticker: 'Y1', pool_name: 'Yen', value_eur: 50 }),
    ];
    expect(buildTreemapData(pools, holdings, 1000)).toEqual([{
      name: 'Asie', pool: 'Asie', poolColor: '#111111',
      children: [{ name: 'A1', value: 250, pool: 'Asie', poolColor: '#111111', pct: 25 }],
    }]);
  });

  it('falls back to a single pool-level child when the pool has no positive position', () => {
    const [node] = buildTreemapData([pool({ name: 'Or', current_value_eur: 80, current_pct: 8 })], [], 1000);
    expect(node.children).toEqual([{ name: 'Or', value: 80, pool: 'Or', poolColor: '#B8860B', pct: 8 }]);
  });
});

describe('strategySharePct', () => {
  it('divides by invested assets, never by the total portfolio', () => {
    expect(strategySharePct(dashboard({}), 600)).toBe('60.0 %');
  });

  it('formats zero in the current locale when nothing is invested', () => {
    expect(strategySharePct(dashboard({ invested_eur: 0 }), 600)).toBe('0.0 %');
  });
});

describe('poolPositionsSorted', () => {
  it('keeps the pool positive positions, largest first', () => {
    const holdings = [
      holding({ ticker: 'S', value_eur: 5 }),
      holding({ ticker: 'B', value_eur: 50 }),
      holding({ ticker: 'Z', value_eur: 0 }),
      holding({ ticker: 'O', pool_name: 'Yen', value_eur: 99 }),
    ];
    expect(poolPositionsSorted(holdings, 'Asie').map((h) => h.ticker)).toEqual(['B', 'S']);
  });
});

describe('color and sign helpers', () => {
  it('gapColor is neutral within 2 points, green above, red below', () => {
    expect(gapColor(2)).toBe('inherit');
    expect(gapColor(-2)).toBe('inherit');
    expect(gapColor(2.1)).toBe(ui.text.success);
    expect(gapColor(-2.1)).toBe(ui.text.danger);
  });

  it('signColor follows the sign, undefined for zero', () => {
    expect(signColor(1)).toBe(ui.text.success);
    expect(signColor(-1)).toBe(ui.text.danger);
    expect(signColor(0)).toBeUndefined();
  });

  it('signPrefix adds + to positive figures only', () => {
    expect(signPrefix(1)).toBe('+');
    expect(signPrefix(0)).toBe('');
    expect(signPrefix(-1)).toBe('');
  });

  it('unrealizedPvPct is null for a zero cost basis', () => {
    expect(unrealizedPvPct(50, 200)).toBe(25);
    expect(unrealizedPvPct(50, 0)).toBeNull();
  });

  it('exposes the default pool color', () => {
    expect(DEFAULT_SERIES_COLOR).toBe('#6A6E73');
  });
});
