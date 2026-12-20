// SPDX-License-Identifier: AGPL-3.0-or-later
// Interface colours (text, links, status, backgrounds, borders) as PatternFly 6 design tokens,
// so the app follows the PatternFly theme (and a future dark mode) instead of hard-coded hex
// values. Data colours shown in charts, legends and swatches live in theme/chartPalette.ts.
// See .claude/rules/ui-colors.md for which token replaces which former hex value.

const token = (name: string) => `var(--pf-t--global--${name})`;
// PatternFly 6 has no semantic token for a very light tint, so those come from its base palette.
const paletteToken = (name: string) => `var(--pf-t--color--${name})`;

export const ui = {
  text: {
    regular: token('text--color--regular'),
    subtle: token('text--color--subtle'),
    link: token('text--color--link--default'),
    onBrand: token('text--color--on-brand--default'),
    danger: token('text--color--status--danger--default'),
    success: token('text--color--status--success--default'),
    warning: token('text--color--status--warning--default'),
  },
  brand: token('color--brand--default'),
  background: {
    primary: token('background--color--primary--default'),
    secondary: token('background--color--secondary--default'),
    danger: paletteToken('red--10'),
    info: paletteToken('blue--10'),
    warning: paletteToken('orange--10'),
    success: paletteToken('green--10'),
    // Dark app chrome (masthead, sidebar, switcher), paired with text.onBrand.
    inverse: token('background--color--inverse--default'),
  },
  border: {
    default: token('border--color--default'),
    subtle: token('border--color--subtle'),
    // A visible mid-grey line (e.g. a dashed 'editable' underline), close to the former #aaa.
    strong: token('border--color--200'),
    brand: token('border--color--brand--default'),
    danger: token('border--color--status--danger--default'),
    success: token('border--color--status--success--default'),
    warning: token('border--color--status--warning--default'),
  },
  // Solid status fills (indicator bars, dots), where a text or border role doesn't fit.
  status: {
    success: token('color--status--success--default'),
    warning: token('color--status--warning--default'),
    danger: token('color--status--danger--default'),
  },
} as const;

/** Alternating row background of the striped tables: plain for even rows, tinted for odd ones. */
export const zebraRowStyle = (index: number): { backgroundColor: string } => ({
  backgroundColor: index % 2 === 0 ? ui.background.primary : ui.background.secondary,
});
