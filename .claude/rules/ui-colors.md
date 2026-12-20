---
paths: ["frontend/src/**/*.{tsx,css}", "frontend/src/theme/*.ts"]
---

## Colours and styles in the frontend

Two kinds of colour, two homes. Never write a hex colour in a component.

- **Interface colours** (text, links, status, backgrounds, borders) are PatternFly 6 design
  tokens, through `theme/uiColors.ts` (`ui.text.subtle`, `ui.border.default`...) or, in a CSS
  file, the same `var(--pf-t--global--...)` token directly. The app then follows the PatternFly
  theme.
- **Data colours** (what a chart series, legend bullet or swatch means: a pool, a strategy, a
  position, an account) are fixed hex values in `theme/chartPalette.ts`, one definition per
  palette, so charts keep the colours the user recognises. Victory/recharts props take them
  directly. `utils/currencyColors.ts` keeps its currency row tints for the same reason.
- A colour the user picks and the database stores (pool or broker colour, `DEFAULT_ENTITY_COLOR`)
  is data: it stays a hex value.
- **A pool's colour always goes through `utils/poolColors.ts`** (`getPoolColor`, `poolColorMap`,
  `poolShades` for lighter variants), never `POOL_COLORS[name]` directly: that palette is only the
  fallback for a pool with no stored colour. The treemap's asset shades and the Performance
  chart's pool curves once read the palette by pool name, so a colour changed in Configuration
  portefeuille showed in the donut but not there.

Pick the `ui.*` key (or, in CSS, its `var(--pf-t--global--*)` token) with the same role: see
`theme/uiColors.ts`, whose keys are grouped by role (`text`, `border`, `background`, `status`,
`brand`). Dark chrome (masthead, sidebar, switcher) is `ui.background.inverse` with
`ui.text.onBrand`.

The four tints (`ui.background.danger/info/warning/success`) come from PatternFly's base palette
(`--pf-t--color--{red,blue,orange,green}--10`), since PatternFly 6 has no semantic token that
light: its `color--nonstatus--*--100` step is visibly more saturated. In CSS, write the same
`var(--pf-t--color--blue--10)` names.

One accepted exception: `index.css`'s `.dark-sidebar-nav` overrides set PatternFly's own nav
custom properties with white `rgba(...)`/hex values for the dark sidebar.

**Styles.** A static style object (no value computed at render time) moves to a CSS class in
the area's own stylesheet (e.g. `pages/globalConfig/globalConfig.css`, imported by the
component), with an area prefix on every class (`gc-`, `tx-`...) so areas never collide. A style
that depends on render-time values (a computed width, a position, a data colour) stays inline,
with its colours taken from `ui`/the palette. Layout values (sizes, margins, paddings, font
sizes) keep their exact values. Tests assert the token, never a hex value.
