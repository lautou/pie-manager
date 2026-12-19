// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { DEFAULT_SERIES_COLOR, POOL_COLORS } from '../theme/chartPalette';
import { getPoolColor, poolColorMap, poolShades } from './poolColors';

describe('getPoolColor', () => {
  it.each([
    ['uses the stored colour first', 'Asie', [{ name: 'Asie', color: '#AABBCC' }], '#AABBCC'],
    ['falls back to POOL_COLORS when no colour is stored', 'Asie', [{ name: 'Asie', color: null }], POOL_COLORS.Asie],
    ['falls back to the default gray for an unknown name', 'Unknown', [{ name: 'Asie', color: '#AABBCC' }], DEFAULT_SERIES_COLOR],
    ['falls back to POOL_COLORS without a pool list', 'Or', undefined, POOL_COLORS.Or],
  ])('%s', (_label, name, pools, expected) => {
    expect(getPoolColor(name, pools)).toBe(expected);
  });
});

describe('poolColorMap', () => {
  it('maps every name to its stored or fallback colour', () => {
    expect(poolColorMap(['Asie', 'Or', 'Custom'], [{ name: 'Asie', color: '#FF8000' }]))
      .toEqual({ Asie: '#FF8000', Or: POOL_COLORS.Or, Custom: DEFAULT_SERIES_COLOR });
  });
});

describe('poolShades', () => {
  it('mixes a #rrggbb colour towards white, lightest last', () => {
    expect(poolShades('#000000')).toEqual(['#4D4D4D', '#6B6B6B', '#8C8C8C', '#ADADAD', '#CCCCCC']);
  });

  it('reads a #rgb colour as its #rrggbb form, in any case', () => {
    expect(poolShades('#f80')).toEqual(poolShades('#FF8800'));
  });

  it('keeps white white', () => {
    expect(new Set(poolShades('#FFFFFF'))).toEqual(new Set(['#FFFFFF']));
  });

  it('returns a non-hex colour as its only shade', () => {
    expect(poolShades('teal')).toEqual(['teal']);
  });
});
