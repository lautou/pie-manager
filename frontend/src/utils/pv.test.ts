// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { gainPct, pvColor } from './pv';
import { ui } from '../theme/uiColors';

describe('pvColor', () => {
  it('is green above zero, red below, neutral at zero', () => {
    expect(pvColor(1)).toBe(ui.text.success);
    expect(pvColor(-1)).toBe(ui.text.danger);
    expect(pvColor(0)).toBe(ui.text.subtle);
  });
});

describe('gainPct', () => {
  it('is the gain as a percentage of the cost basis', () => {
    expect(gainPct(25, 200)).toBe(12.5);
    expect(gainPct(-50, 200)).toBe(-25);
  });

  it('is null without a cost basis', () => {
    expect(gainPct(10, 0)).toBeNull();
  });
});
