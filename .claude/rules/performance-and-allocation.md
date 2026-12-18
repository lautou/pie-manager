---
paths:
  - "backend/app/services/tri_service.py"
  - "backend/app/services/twrr_service.py"
  - "backend/app/services/snapshot_service.py"
  - "backend/app/services/flow_service.py"
  - "backend/app/services/valuation_service.py"
  - "backend/app/services/dashboard_summary_service.py"
  - "backend/app/services/rebalancing_service.py"
  - "backend/app/services/performance_math.py"
  - "backend/app/api/routers/snapshots.py"
  - "backend/app/api/routers/dashboard.py"
  - "backend/app/api/routers/rebalancing.py"
  - "backend/tests/test_snapshots*.py"
  - "frontend/src/pages/dashboard/**"
  - "frontend/src/pages/DashboardPage*.tsx"
  - "frontend/src/pages/performance/**"
  - "frontend/src/pages/PerformancePage*.tsx"
  - "frontend/src/pages/rebalancing/**"
  - "frontend/src/pages/RebalancingPage*.tsx"
---

# Performance boundary and allocation percentages

Moved out of the root `CLAUDE.md`.

## Performance measures the whole portfolio, cash included — critical business rule

IRR (`tri_service`), the whole-portfolio TWRR (`twrr_service.portfolio_twrr`) and the monthly
`performance_pct`/`contributions_eur` (`snapshot_service.compute_monthly_snapshot`) use one
boundary:
- value = invested + cash, `snapshot_service.portfolio_value` (`total_eur + cash_eur`);
- external flows = what crossed the boundary each day, `flow_service.load_external_flows` (the
  only definition, never re-derive it):
  - LIQUIDITE.* deposits/withdrawals, net of the forex-position rows (XXXEUR=X) they fund. A
    wallet-to-JPYEUR=X conversion (a LIQUIDITE withdrawal + a forex buy) is internal and cancels
    out;
  - share grants (Attribution, e.g. vested RSUs) are contributions worth their recorded amount,
    not gains (a user decision, issue #205). A grant recorded at a zero price contributes
    nothing, so its value reads as a gain;
  - trades, income, fees and taxes are never flows.

The monthly contributions once summed the LIQUIDITE.* rows alone, so a conversion read as a
gain or a loss there while the TWRR and IRR cancelled it.

Mixing boundaries (flows = deposits, value = pools only) once counted every uninvested deposit
as a loss and every conversion as a gain. Pool, strategy and position TWRRs keep their own
boundary (the pool's value, its buys as inflows), and allocation % stay on invested value.

`daily_snapshots.cash_eur` comes from `cash_service.wallet_balances_at`: today's stored wallet
balances minus every movement dated after the snapshot (what `apply_transaction_cash` applied),
never a forward sum. `compute_daily_snapshot` fills it; for older rows (NULL), the backend's
startup job `fill_missing_snapshots` ends with `backfill_snapshot_cash`, idempotent. A negative
rolled-back balance means the recorded history misses movements (e.g. deposits never entered):
fix the data, don't clamp.

## Pool/strategy allocation % excludes uninvested cash — critical business rule

`GET /api/dashboard/` (`dashboard_summary_service.build_dashboard`) returns both `total_eur` (pools + liquidity) and
`invested_eur` (pools only). Every allocation percentage — per-pool `current_pct`/`gap_pct`, the
Offensive/Defensive split, and any individual position's "% of X" — must be computed against
`invested_eur`, never `total_eur`. Uninvested cash sits outside the Offensive/Defensive pool
strategy entirely; dividing by `total_eur` dilutes every pool's share and makes its gap vs.
`target_pct` look wrong by the portfolio's cash ratio. `total_eur` is only ever used as a raw EUR
amount (the "Total portfolio" headline figure) — never as a percentage denominator.

