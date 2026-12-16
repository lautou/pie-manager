// SPDX-License-Identifier: AGPL-3.0-or-later
// Interface colours (text, links, status, backgrounds, borders) as PatternFly 6 design tokens,
// so the app follows the PatternFly theme (and a future dark mode) instead of hard-coded hex
// values. Data colours shown in charts, legends and swatches live in theme/chartPalette.ts.
// See .claude/rules/ui-colors.md for which token replaces which former hex value.

const token = (name: string) => `var(--pf-t--global--${name})`;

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
    danger: token('color--nonstatus--red--100'),
    info: token('color--nonstatus--blue--100'),
    warning: token('color--nonstatus--orange--100'),
    success: token('color--nonstatus--green--100'),
  },
  border: {
    default: token('border--color--default'),
    subtle: token('border--color--subtle'),
    brand: token('border--color--brand--default'),
    danger: token('border--color--status--danger--default'),
    success: token('border--color--status--success--default'),
    warning: token('border--color--status--warning--default'),
  },
} as const;
