// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import PvCell from './PvCell';
import { ui } from '../theme/uiColors';
import { formatPct1 } from '../utils/format';

const plain = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');

describe('PvCell', () => {
  it.each([
    [12.5, '+12,50 €', ui.text.success],
    [-3, '-3,00 €', ui.text.danger],
    [0, '0,00 €', ui.text.subtle],
  ])('shows %s as a signed, sign-coloured EUR amount', (val, text, color) => {
    render(<PvCell val={val} />);
    const el = screen.getByText((_, node) => node?.tagName === 'SPAN' && plain(node.textContent) === text);
    expect(el.style.color).toBe(color);
  });

  it('takes another format, element and class', () => {
    render(<PvCell val={2.4} format={(v) => formatPct1(v, true)} as="strong" className="x-big" />);
    const el = screen.getByText('+2,4 %');
    expect(el.tagName).toBe('STRONG');
    expect(el.className).toBe('x-big');
  });
});
