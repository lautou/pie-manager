// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import {
  afterTotalFor, barPosition, formatGapPct, hybridResidualGap, isHybridSufficient, modeTrade,
  poolSimulationView, severityLabelKey, severityLevel, summarizeSimulation,
} from './rebalancing.utils';
import type { RebalancingPoolResult, RebalancingResult } from '../../types';

function pool(overrides: Partial<RebalancingPoolResult> = {}): RebalancingPoolResult {
  return {
    id: 1, name: 'Pool A', strategy: 'Offensive', target_pct: 0.25,
    current_value: 25000, current_pct: 25, target_value_after: 27500,
    injection_amount: 2500, rebalance_amount: -100, hybrid_amount: 1500,
    injection_fee: 1, rebalance_fee: 2, hybrid_fee: 3,
    injection_net: 2499, rebalance_net: -98, hybrid_net: 1497,
    ...overrides,
  };
}

function simulation(overrides: Partial<RebalancingResult> = {}): RebalancingResult {
  return {
    total_current: 100000, total_apport: 10000, total_after: 110000,
    liquidity_available: 1000, external_injection: 9000,
    injection_total_needed: 8000, injection_blocking_pools: [],
    pools: [pool()],
    ...overrides,
  };
}

describe('severityLevel', () => {
  it.each([
    [0, 'ok'], [0.99, 'ok'], [-0.99, 'ok'],
    [1, 'warning'], [-1.5, 'warning'],
    [2, 'danger'], [-7, 'danger'],
  ] as const)('gap %s with ok=1 / warning=2 is %s', (gap, level) => {
    expect(severityLevel(gap, 1, 2)).toBe(level);
  });
});

describe('severityLabelKey', () => {
  it.each([
    ['ok', 'onTargetLabel'], ['warning', 'warningLabel'], ['danger', 'dangerLabel'],
  ] as const)('%s maps to %s', (level, key) => {
    expect(severityLabelKey(level)).toBe(key);
  });
});

describe('summarizeSimulation', () => {
  it('keeps pools with a target or still holding money, and reads budget, totals and needed amount', () => {
    const emptyLegacy = pool({ id: 2, name: 'Legacy', target_pct: 0, current_value: 0.01 });
    const heldLegacy = pool({ id: 3, name: 'Old', target_pct: 0, current_value: 236 });
    const s = summarizeSimulation(simulation({ pools: [pool(), emptyLegacy, heldLegacy] }));
    expect(s.pools.map((p) => p.id)).toEqual([1, 3]);
    expect(s.budget).toBe(10000);
    expect(s.totalCurrent).toBe(100000);
    expect(s.totalNeeded).toBe(8000);
    expect(s.isFullyRebalanced).toBe(true);
  });

  it('is fully rebalanced within 0.50 € of the needed amount, not beyond', () => {
    expect(summarizeSimulation(simulation({ total_apport: 99.5, injection_total_needed: 100 })).isFullyRebalanced).toBe(true);
    expect(summarizeSimulation(simulation({ total_apport: 99.49, injection_total_needed: 100 })).isFullyRebalanced).toBe(false);
  });

  it('is never fully rebalanced when no injection can reach every target (null)', () => {
    const s = summarizeSimulation(simulation({ total_apport: 1e9, injection_total_needed: null }));
    expect(s.totalNeeded).toBeNull();
    expect(s.isFullyRebalanced).toBe(false);
  });

  it('sums and names the blocking pools', () => {
    const s = summarizeSimulation(simulation({
      injection_total_needed: null,
      injection_blocking_pools: [
        { id: 3, name: 'Legacy', current_value: 1200 },
        { id: 4, name: 'Old', current_value: 300.5 },
      ],
    }));
    expect(s.blockingPools).toHaveLength(2);
    expect(s.blockingAmount).toBe(1500.5);
    expect(s.blockingNames).toBe('Legacy, Old');
  });

  it('falls back to empty values for a partial response', () => {
    const s = summarizeSimulation({ total_after: 100 } as unknown as RebalancingResult);
    expect(s).toEqual({
      pools: [], budget: 0, totalCurrent: 0, totalNeeded: null, isFullyRebalanced: false,
      blockingPools: [], blockingAmount: 0, blockingNames: '',
    });
  });
});

describe('hybridResidualGap / isHybridSufficient', () => {
  it('adds up only the shortfalls below target after the hybrid trades', () => {
    const under = pool({ target_pct: 0.5, current_value: 40000, hybrid_amount: 5000 }); // target 50000 → 5000 short
    const over = pool({ id: 2, target_pct: 0.5, current_value: 60000, hybrid_amount: 0 }); // above target → 0
    expect(hybridResidualGap([under, over], 100000, 1)).toBe(5000);
  });

  it('leaves out a shortfall within the on-target tolerance, counts one at the tolerance', () => {
    // tolerance 1% of 100000 = 1000 €
    const within = pool({ target_pct: 0.5, current_value: 49100, hybrid_amount: 0 }); // 900 short → on target
    const atTolerance = pool({ id: 2, target_pct: 0.5, current_value: 49000, hybrid_amount: 0 }); // 1000 short
    expect(hybridResidualGap([within], 100000, 1)).toBe(0);
    expect(hybridResidualGap([within, atTolerance], 100000, 1)).toBe(1000);
  });

  it('is 0 for no pools', () => {
    expect(hybridResidualGap([], 100000, 1)).toBe(0);
  });

  it('is sufficient strictly below 0.50 €', () => {
    expect(isHybridSufficient(0.49)).toBe(true);
    expect(isHybridSufficient(0.5)).toBe(false);
  });
});

describe('modeTrade', () => {
  it.each([
    ['contribution', { amount: 2500, fee: 1, net: 2499 }],
    ['hybrid', { amount: 1500, fee: 3, net: 1497 }],
    ['hard', { amount: -100, fee: 2, net: -98 }],
  ] as const)('%s reads its own amount, fee and net', (mode, expected) => {
    expect(modeTrade(pool(), mode)).toEqual(expected);
  });

  it.each(['contribution', 'hybrid', 'hard'] as const)('%s defaults a missing fee and net to 0', (mode) => {
    const partial = { ...pool() } as Partial<RebalancingPoolResult>;
    delete partial.injection_fee; delete partial.hybrid_fee; delete partial.rebalance_fee;
    delete partial.injection_net; delete partial.hybrid_net; delete partial.rebalance_net;
    const { fee, net } = modeTrade(partial as RebalancingPoolResult, mode);
    expect(fee).toBe(0);
    expect(net).toBe(0);
  });
});

describe('afterTotalFor', () => {
  it('uses total_current in hard mode and total_after otherwise', () => {
    expect(afterTotalFor('hard', 100, 150)).toBe(100);
    expect(afterTotalFor('contribution', 100, 150)).toBe(150);
    expect(afterTotalFor('hybrid', 100, 150)).toBe(150);
  });
});

describe('poolSimulationView', () => {
  it('computes the after value, percentages, gaps and severities of a buy', () => {
    const v = poolSimulationView(pool({ current_pct: 22 }), 'contribution', 110000, 1, 2);
    expect(v).toEqual({
      amount: 2500, fee: 1, net: 2499,
      afterValue: 27500, afterPct: 25, targetPct: 25, currentPct: 22,
      isSell: false, gapBefore: -3, gapAfter: 0,
      levelBefore: 'danger', levelAfter: 'ok',
    });
  });

  it('flags a sell below -0.01 € only', () => {
    expect(poolSimulationView(pool(), 'hard', 100000, 1, 2).isSell).toBe(true);
    expect(poolSimulationView(pool({ rebalance_amount: -0.01 }), 'hard', 100000, 1, 2).isSell).toBe(false);
  });

  it('falls back to 0% after when the denominator is zero', () => {
    expect(poolSimulationView(pool(), 'hard', 0, 1, 2).afterPct).toBe(0);
  });
});

describe('barPosition', () => {
  it('places a percentage on a scale of 1.5× the target, capped at 100', () => {
    expect(barPosition(25, 25)).toBeCloseTo(66.667, 3);
    expect(barPosition(15, 20)).toBe(50);
  });

  it('is full for any holding of a pool without a target, empty without one', () => {
    expect(barPosition(0.2, 0)).toBe(100);
    expect(barPosition(0, 0)).toBe(0);
  });
});

describe('formatGapPct', () => {
  it('signs a gap and shows a gap rounding to zero as plain 0.0', () => {
    expect(formatGapPct(0.84)).toBe('+0.8');
    expect(formatGapPct(-1.26)).toBe('-1.3');
    expect(formatGapPct(0.04)).toBe('0.0');
    expect(formatGapPct(-0.04)).toBe('0.0');
    expect(formatGapPct(0)).toBe('0.0');
    expect(barPosition(90, 20)).toBe(100);
  });
});
