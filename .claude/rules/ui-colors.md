---
paths: ["frontend/src/**/*.{tsx,css}", "frontend/src/theme/*.ts"]
---

## Colours and styles in the frontend

Two kinds of colour, two homes. Never write a hex colour in a component.

- **Interface colours** (text, links, status, backgrounds, borders) are PatternFly 6 design
  tokens, through `theme/uiColors.ts` (`ui.text.subtle`, `ui.border.default`...) or, in a CSS
  file, the same `var(--pf-t--global--...)` token directly. The app then follows the PatternFly
  theme instead of PatternFly 5 leftovers.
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

Former hex value → interface token (`ui.*`, or the `var(--pf-t--global--*)` name in CSS):

| Former hex (as text / as a border / as a background) | Token |
|---|---|
| `#6A6E73`, `#8A8D90`, `#888`, `#999`, `#aaa`, `#bbb`, `#555`, `#444` as text | `ui.text.subtle` (`text--color--subtle`) |
| `#1b1d21`, `#111111`, `#222`, `#333`, `#000` as text | `ui.text.regular` (`text--color--regular`) |
| `#0066CC`, `#1967D2` as link/accent text | `ui.text.link` (`text--color--link--default`) |
| `#0066CC` as an accent border / selected outline | `ui.border.brand` (`border--color--brand--default`) |
| `#0066CC` as a filled accent background (with white text) | `ui.brand` + `ui.text.onBrand` |
| `#C9190B`, `#D93025`, `#c00`, `#ff0000` (errors, losses, delete) | text `ui.text.danger`, border `ui.border.danger` |
| `#137333`, `#3E8635`, `#34A853`, `#155724` (success, gains) | text `ui.text.success`, border `ui.border.success` |
| `#E65100`, `#F0AB00`, `#856404`, `#795600`, `#C46100` (warnings) | text `ui.text.warning`, border `ui.border.warning` |
| `#fff` background | `ui.background.primary` |
| `#f5f5f5`, `#fafafa`, `#f9f9f9`, `#f0f0f0`, `#eee` background | `ui.background.secondary` |
| `#d4d4d4`, `#d2d2d2`, `#ccc`, `#ddd`, `#bbb`, `#e0e0e0` border | `ui.border.default` |
| `#e8e8e8`, `#f0f0f0`, `#eee` border (very light separators) | `ui.border.subtle` |
| `#aaa`, `#999` as a border that must stay visible (dashed "editable" underline) | `ui.border.strong` (`border--color--200`) |
| `#FAEAE8` background (danger tint) | `ui.background.danger` |
| `#e8f0fe`, `#E3F2FD`, `#f0f8ff`, `#E8F4FD`, `#E7F3FF`, `#F0F7FF`, `#F0F4FF`, `#B3D4FF` background (selected / info tint) | `ui.background.info` |
| `#FFF3E0`, `#FFF7E6`, `#FFF3CD`, `#FFFDE7` background (warning tint) | `ui.background.warning` |
| `#E6F4EA`, `#D4EDDA` background (success tint) | `ui.background.success` |
| `#1b1d21` background (dark masthead, sidebar, switcher), with white text | `ui.background.inverse` + `ui.text.onBrand` |
| `#34A853`, `#E65100`, `#D93025`, `#C9190B` as a solid fill (indicator bar, status dot) | `ui.status.success` / `.warning` / `.danger` (`color--status--*--default`) |

The four tints (`ui.background.danger/info/warning/success`) come from PatternFly's base palette
(`--pf-t--color--{red,blue,orange,green}--10`), since PatternFly 6 has no semantic token that
light: its `color--nonstatus--*--100` step is visibly more saturated than the former tints. In
CSS, write the same `var(--pf-t--color--blue--10)` names.

A hex value not in this table: pick the token with the same role, and list it in your report.

**Styles.** A static style object (no value computed at render time) moves to a CSS class in
the area's own stylesheet (e.g. `pages/globalConfig/globalConfig.css`, imported by the
component), with an area prefix on every class (`gc-`, `tx-`...) so areas never collide. A style
that depends on render-time values (a computed width, a position, a data colour) stays inline,
with its colours taken from `ui`/the palette. Layout values (sizes, margins, paddings, font
sizes) keep their exact values. Tests that asserted a former hex value assert the token instead.
