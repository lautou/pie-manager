// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { makeProduct } from '../../../tests/utils/factories';
import type { PoolListItem } from '../../types';
import { availablePoolProducts, parseTargetPct, poolSortValue, targetPctInput } from './admin.utils';

const pool: PoolListItem = {
  id: 1, portfolio_id: 1, name: 'Core', strategy: 'Defensive', target_pct: 0.3, is_active: false, color: null, product_count: 4,
};

describe('poolSortValue', () => {
  it('sorts on the raw field, active as 1/0', () => {
    expect(poolSortValue(pool, 'name')).toBe('Core');
    expect(poolSortValue(pool, 'strategy')).toBe('Defensive');
    expect(poolSortValue(pool, 'target_pct')).toBe(0.3);
    expect(poolSortValue(pool, 'product_count')).toBe(4);
    expect(poolSortValue(pool, 'is_active')).toBe(0);
    expect(poolSortValue({ ...pool, is_active: true }, 'is_active')).toBe(1);
  });
});

describe('targetPctInput', () => {
  it.each([[0.25, '25'], [0.125, '12.5'], [0.07, '7'], [0, '0']])('shows %s as "%s", decimals kept, float noise dropped', (ratio, expected) => {
    expect(targetPctInput(ratio)).toBe(expected);
  });
});

describe('parseTargetPct', () => {
  it('turns a percentage into a ratio', () => {
    expect(parseTargetPct('25')).toBe(0.25);
    expect(parseTargetPct('0')).toBe(0);
    expect(parseTargetPct('100')).toBe(1);
  });

  it('rejects a non-number or a value outside 0-100', () => {
    expect(parseTargetPct('abc')).toBeNull();
    expect(parseTargetPct('-1')).toBeNull();
    expect(parseTargetPct('101')).toBeNull();
  });
});

describe('availablePoolProducts', () => {
  const products = [
    makeProduct({ ticker: 'CW8', name: 'World ETF' }),
    makeProduct({ ticker: 'PAEEM', name: 'Emerging' }),
    makeProduct({ ticker: 'GOLD', name: 'Gold bar' }),
  ];

  it('drops products already in the pool', () => {
    expect(availablePoolProducts(products, [{ ticker: 'CW8' }], '').map(p => p.ticker)).toEqual(['PAEEM', 'GOLD']);
  });

  it('matches the search on ticker or name, ignoring case', () => {
    expect(availablePoolProducts(products, [], 'paeem').map(p => p.ticker)).toEqual(['PAEEM']);
    expect(availablePoolProducts(products, [], 'BAR').map(p => p.ticker)).toEqual(['GOLD']);
  });

  it('returns at most 10 products', () => {
    const many = Array.from({ length: 12 }, (_, i) => makeProduct({ ticker: `T${i}`, name: `P${i}` }));
    expect(availablePoolProducts(many, [], '')).toHaveLength(10);
  });
});
