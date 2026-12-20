---
paths:
  - "backend/app/services/rebalancing_service.py"
  - "frontend/src/pages/RebalancingPage.tsx"
  - "frontend/src/pages/rebalancing/**"
  - "frontend/src/pages/GlobalConfigPage.tsx"
---

## Rebalancing — "après %" denominator depends on simulation mode

`RebalancingPage.tsx` has 3 simulation modes: `contribution` (injection only), `hybrid`
(injection + sells if needed), `hard` (Rééquilibrage complet — sells overweight pools and
reinvests into underweight ones, **no external injection**). The displayed post-trade
percentage for a pool (`afterPct = afterValue / afterTotal * 100`) must use a
**mode-dependent denominator**:
- `contribution`/`hybrid`: `rebalData.total_after` (current + available liquidity + external
  injection) — correct, since these modes actually grow the portfolio total.
- `hard`: `total_current` — the backend's `rebalance_amount` for this mode is computed
  against `total_current` alone (no injection), so dividing by `total_after` instead (which
  still includes any leftover uninvested cash) inflates the denominator and makes every pool
  appear to land below its target even when the underlying trade amounts are correct.

Both live in `pages/rebalancing/rebalancing.utils.ts` (`afterTotalFor`, `poolSimulationView`).
Guard `afterTotal > 0 ? afterValue / afterTotal * 100 : 0` — a zero denominator (empty
portfolio with a pending injection) must fall back to 0%, not NaN/Infinity.

## Rebalancing — "capital insuffisant" needed-amount is backend-computed, not a frontend estimate

`compute_injection_total_needed` (`rebalancing_service.py`) answers "how much total capital
(liquidity + injection) would it take to bring every pool to at least its target via
injection alone, no selling" — returned as `injection_total_needed` in the rebalancing API
response and consumed as-is by the "Injection seule" sufficiency banner
(`pages/rebalancing/SimulationBanners.tsx`, fed by `summarizeSimulation` in `rebalancing.utils.ts`).
It solves by fixed-point iteration, not a single closed-form pass: growing the total pulls up
every pool's euro target, which can push an already near-target pool below its own target
even though it received no money — the underweight set is recomputed and grown until it
stabilizes. Returns `None` when even unlimited injection can't satisfy every pool (the
underweight set's combined target_pct reaches 100%).

**`None` is a common, expected real-world outcome, not just a defensive guard**: a "Legacy" pool with `target_pct=0` holding real
value (an old holding no longer part of the active strategy) makes `None` mathematically
*guaranteed*, not just possible, the moment its value exceeds one cent — proven via the
iteration's own conservation identity: with that pool as the sole remaining complement
member, its current value must equal `target_pct(=0) * total_after - legacy_value`, forcing
it into the underweight set at some iteration no matter how large `total_after` grows, since
the active pools already target 100% between them and can never fully absorb a total that
also includes the legacy pool's frozen, off-target money. `find_untargeted_pools_with_value`
(pools with `target_pct≈0` and `current_value > 0.01`) identifies the actual blocking pool(s),
returned as `injection_blocking_pools` in the API response — the sufficiency banner names them
in the banner (`insufficientImpossibleWithCause`) instead of a vague "even with unlimited
capital" message. Only truly malformed input (e.g. a partial pool subset whose targets don't
sum to 1) hits this without an identifiable blocking pool, in which case the banner falls back
to the generic `insufficientImpossible` message.

**Why backend, not frontend:** the needed amount is computed next to the real allocation
algorithm so the two can't drift apart. A former frontend-only closed form under-estimated it in
the flip-underweight case above, so the banner's shortfall contradicted the suggested buys.

## Rebalancing — gap severity thresholds are configurable, not hardcoded

`rebalancing.tolerance_ok_pct` (default 1) and `rebalancing.tolerance_warning_pct` (default 2)
are `SystemSetting` rows edited via the "Rééquilibrage — seuils de tolérance" card in
Configuration générale (`GlobalConfigPage.tsx`), read in `RebalancingPage.tsx` via
`useSystemSetting`. A single absolute-value severity scale (`|gap| < ok` → green,
`ok ≤ |gap| < warning` → orange, `|gap| ≥ warning` → red) drives the per-pool label and both
the before/after allocation bars uniformly; never add a separate hardcoded threshold.

**The zero-action pool label is self-explanatory and severity-only, no over/under direction**
(`onTargetLabel`/`warningLabel`/`dangerLabel`, `severityLabelKey` in
`pages/rebalancing/rebalancing.utils.ts`, e.g. "Déséquilibre léger (écart entre 1% et 2% — à
surveiller)"): the actual configured `ok`/`warning` values are
interpolated into the text itself, never hardcoded, so the label stays accurate if those
settings change. The visible label deliberately has no "Surpondéré"/"Sous-pondéré" direction,
but the underweight case
(`gapBefore < 0` and non-ok) still wraps the label in `underweightTooltip`, since "capital
insufficient to act" is real explanatory context a bare severity level can't convey.

## Rebalancing — `tolerance_ok_pct` also gates the computed trade amount, not just the label

`compute_rebalancing` (`rebalancing_service.py`) reads `rebalancing.tolerance_ok_pct` itself
(`get_tolerance_ok_pct`, through `settings_service.get_float_setting`, same `SystemSetting` key
and default as the frontend), so the trade amounts and the severity label agree: the pool card
(`pages/rebalancing/PoolSimulationCard.tsx`) shows an "Acheter/Vendre X €" badge whenever
`Math.abs(amount) > 0.01`, so a raw sub-tolerance gap would show a buy on a pool labelled
"✅ En cible".

**The tolerance is measured in euros of each mode's own total**: `total_after` for hybride,
`total_current` for rééquilibrage complet. Never gate on "today's gap vs total_current" alone: a
single pool targeting 100% is always exactly 100% of `total_current`, which would read it as on
target even when it is far below its post-injection euro target (`test_tolerance_does_not_suppress_sole_pool_far_below_its_own_target`).
**One global trigger, then all or nothing, in every mode (a user decision).** The tolerance only
decides whether rebalancing is worth it: as soon as one pool is off target by the tolerance or
more (`_needs_rebalancing`), every pool goes back toward its target, small gaps included.
- Hybride and Rééquilibrage complet: triggered, every pool goes to its exact target
  (`_full_rebalance`); otherwise nothing is sold. Never filter small sells per pool: the buys
  count on them, so in rééquilibrage complet they would exceed the sells.
- Injection seule never sells, so the trigger can't change its amounts: the apport always follows
  every pool's raw shortfall (`_place_apport`), the same split as Hybride not triggered. The
  tolerance has no effect on its amounts, only on the labels
  (`test_injection_ignores_tolerance_and_follows_every_raw_shortfall`).

**Injection seule and Hybride always place the whole apport (#285, a user decision)**, and the
sells of rééquilibrage complet finance its buys exactly: amounts add up to `total_apport`, or to 0,
to the cent (`_round_to_total` puts the rounding remainder on the largest amount). The "après"
percentages divide by `total_after`, which counts the whole apport, so any euro left unplaced
would show as a spurious under-target gap on every pool:
- Injection seule, and Hybride not triggered: the apport goes to the pools below target, by
  shortfall, with no sell (`_place_apport`), whatever its size, including the day's leftover cash.
- Targets summing to less than 100%: the money they leave over follows the target weights.

A pool without a target that still holds money (a "Legacy" pool) is sold in full by Hybride and
Rééquilibrage complet, so it gets a card too (`summarizeSimulation` keeps pools with
`target_pct > 0` or `current_value > 0.01`); its bar is full or empty, never scaled on a zero
target (`barPosition`); without it, that sell order would be hidden.

The Hybride banner's "a gap persists" amount (`hybridResidualGap`) counts only the pools still
short of target by at least `tolerance_ok_pct` of `total_after`, so a pool shown "✅ En cible"
never raises a "partial rebalancing" warning.

See `test_tolerance_is_a_global_trigger_then_every_pool_goes_to_target`,
`test_full_rebalance_sells_finance_the_buys_when_small_gaps_would_not_trade_alone` and
`test_tolerance_all_pools_within_band_still_places_small_apport_without_sells`.

## Rebalancing — banner/card copy conventions

Every "capital" banner (Injection seule and Hybride, sufficient/insufficient/partial/
impossible) appends `liquidityIncluded` ("Incluant liquidités à répartir : {{liquidity}}.") on
its own line, where `{{liquidity}}` is `total_apport` (liquidity + any typed injection), not
liquidity alone: the combined amount is what the simulation distributes (a user decision). The
"impossible"
banner's own explanation and its "switch mode" call-to-action are two more separate lines
(`insufficientImpossible(WithCause)` / `switchModeHint`), not one run-on sentence. Each pool
card shows one visible "Cible : X%" label above the Actuel/Après bars (shared by both, since the
target doesn't change between them) and a per-row `Écart actuel` / `Écart cible` label next to
each bar, never one combined line at the bottom.
