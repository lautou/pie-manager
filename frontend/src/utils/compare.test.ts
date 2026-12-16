// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { compareText } from './compare';

describe('compareText', () => {
  it('sorts accented names among their unaccented letters, in French order', () => {
    const names = ['Or physique', 'Épargne', 'actions', 'Fonds', 'Zinc', 'Ecole'];
    expect([...names].sort(compareText)).toEqual(['actions', 'Ecole', 'Épargne', 'Fonds', 'Or physique', 'Zinc']);
  });

  it('returns 0 for equal strings and a sign for different ones', () => {
    expect(compareText('IWDA', 'IWDA')).toBe(0);
    expect(compareText('AAA', 'BBB')).toBeLessThan(0);
    expect(compareText('BBB', 'AAA')).toBeGreaterThan(0);
  });
});
