---
paths:
  - "frontend/src/pages/GlobalConfigPage.tsx"
  - "frontend/src/pages/globalConfig/**"
  - "frontend/src/pages/IndicatorsPage*.tsx"
  - "frontend/src/pages/MacroContextPage*.tsx"
  - "frontend/src/components/SettingField.tsx"
  - "frontend/src/components/CrudManager.tsx"
  - "frontend/src/components/RatioIndicatorChart.tsx"
  - "frontend/src/components/GrowthInflationSection.tsx"
  - "frontend/src/components/MarketPerformanceSection.tsx"
  - "frontend/src/components/SectorPerformanceSection.tsx"
  - "frontend/src/components/EquityPremiumSection.tsx"
  - "frontend/src/components/BondPerformanceSection.tsx"
  - "frontend/src/components/PerformanceSection.tsx"
  - "frontend/src/components/PerformanceBarChart.tsx"
  - "frontend/src/components/QuadrantCard.tsx"
  - "frontend/src/utils/portfolioAllocation.ts"
  - "frontend/src/utils/quadrantContent.ts"
  - "frontend/src/types/indicators.ts"
  - "backend/app/api/code_keyed_routes.py"
  - "backend/app/api/universe_routes.py"
  - "backend/app/api/routers/indicators.py"
  - "backend/app/api/routers/performance_universes.py"
  - "backend/app/api/routers/equity_premium.py"
  - "backend/app/models/macro_indicator.py"
  - "backend/app/models/country_performance.py"
  - "backend/app/models/sector_performance.py"
  - "backend/app/models/bond_performance.py"
  - "backend/app/models/equity_premium.py"
  - "backend/app/services/code_keyed_crud.py"
  - "backend/app/services/macro_indicators_service.py"
  - "backend/app/services/macro_series_price_service.py"
  - "backend/app/services/performance_math.py"
  - "backend/app/services/performance_universe.py"
  - "backend/app/services/country_performance_service.py"
  - "backend/app/services/sector_performance_service.py"
  - "backend/app/services/bond_performance_service.py"
  - "backend/app/services/equity_premium_service.py"
  - "backend/app/tasks/macro_indicators.py"
  - "backend/app/tasks/performance_universe_refresh.py"
  - "backend/app/tasks/series_store.py"
  - "backend/app/tasks/country_performance.py"
  - "backend/app/tasks/sector_performance.py"
  - "backend/app/tasks/bond_performance.py"
  - "backend/app/tasks/equity_premium.py"
  - "backend/app/tasks/yahoo_fetch.py"
---

# Macro indicators and code-keyed universes

The Indicateurs page (`/indicators`, outside `/portfolio/:id/*`, through `GlobalLayout` like
`/config`) is portfolio-independent. Its tabs: growth/inflation ratios, then four bar-chart
leaderboards (country equities, asset classes, equity risk premium, sovereign bonds). Every list
behind them is user-managed CRUD data edited in Configuration générale: no ticker list belongs
in code or in this file. Check the live rows through the API (e.g.
`GET /api/indicators/sector-performance/sectors`), never a doc snapshot.

## Code-keyed universes: shared CRUD, routers and refresh, don't hand-copy

Five `{code, label, ...}` tables share one implementation each layer:

| Model (manager) | Code shape | `currency` | Last-row delete guard | Series keys |
|---|---|---|---|---|
| `MacroRegion` (`RegionManager`) | `[a-z0-9_]{2,20}` | no | yes | `{code}_equity`, `{code}_bond` |
| `CountryPerfConfig` (`MarketCountryManager`) | `[a-z]{2,3}` | yes | no | `country_{code}_equity` |
| `SectorPerfConfig` (`SectorManager`) | `[a-z]{2,20}` | yes | no | `sector_{code}_equity` |
| `EquityPremiumConfig` (`EquityPremiumManager`) | `[a-z]{2,3}` | no | yes | `premium_{code}_equity_yield`, `premium_{code}_bond_yield` |
| `BondPerfConfig` (`BondCountryManager`) | `[a-z]{2,3}` | yes | no | `bond_{code}_govt` |

- **Backend CRUD**: `app/services/code_keyed_crud.py`'s `make_code_keyed_crud(model_cls,
  code_re, invalid_code_message, duplicate_message, field_validators=None,
  last_row_guard_message=None)` returns a `CodeKeyedCrud` (`.list`/`.create`/`.update`/
  `.delete`); each service exposes positionally typed functions under its own names
  (`create_country_config = _country_crud.create`), which tasks and tests call. The three
  performance universes build theirs with `performance_universe.make_universe_config_crud`
  (currency checked against `CURRENCY_RE`, `indicators.invalid_currency`). The country-keyed
  universes share `COUNTRY_CODE_RE`, `invalid_country_code` and `country_exists`. The guard
  raises `ApiError(400, "indicators.last_region")` (and the equity-premium equivalent): those two
  tabs show nothing at all when empty, while an empty leaderboard still renders its chart shell.
- **Services flush, routers commit**: each router call goes through
  `app/api/code_keyed_routes.py`'s `commit_crud(db, call, not_found_detail)` (`None` → 404, then
  commit and refresh).
- **Routers**: country, sector and bond performance and equity premium expose the same surface
  under `/api/indicators` (`GET /{segment}`, CRUD on `/{segment}/{collection}`,
  `POST /{segment}/refresh`, `GET /{segment}/sync-status`), built by
  `app/api/universe_routes.py`'s `make_universe_router(UniverseRoutes(...))`. The performance
  universes share their Pydantic models in `routers/performance_universes.py`; `equity_premium.py`
  has its own. `universe_routes.py` has no `from __future__ import annotations`: FastAPI must
  resolve the body models from the closure. Regions stay in `routers/indicators.py`.
- **Frontend**: `components/CrudManager.tsx`'s `<CrudManager<T>>` renders the table, add/edit
  modal and delete confirmation for all five managers (`pages/globalConfig/UniverseManagers.tsx`),
  each a config object. `modalOrder`/`validationOrder` override the field order where a manager's
  modal differs from its columns. `ProductManager`/`CommissionManager` deliberately stay off
  `CrudManager` (sorting, nested tier grids, conditional fields).
- **Performance refresh and computation** (country, sector, bond): one generic refresh,
  `app/tasks/performance_universe_refresh.py`'s `run_performance_universe_refresh(universe,
  list_configs)` (`HISTORY_WINDOW_DAYS = 450`, storing through `series_store.py`), and one
  computation, `performance_universe.compute_universe_performance(db, universe, configs,
  top_n=None)` (`None`: every valid row ascending; an int: keep the best N, re-sorted ascending).
  A universe is a `PerformanceUniverse(series_key_template, result_cls)` in its service module;
  FX keys and tickers come from `fx_series_key`/`fx_ticker` (`fx_{currency}`, `{CCY}EUR=X`, one
  per distinct non-EUR currency). The `_run_*_performance_refresh`/`compute_*_performance`
  wrappers keep their names; each passes its own module's `list_*_configs` at call time (tests
  patch it there), while `fetch_yahoo_history`/`replace_series_prices`/`httpx`/`get_series`/
  `date` are patched on the generic modules.

**A 6th universe** needs a model, a `make_code_keyed_crud` (or `make_universe_config_crud`) call,
for a leaderboard a `PerformanceUniverse` and two one-line wrappers, a `UniverseRoutes`, a
`CrudManager` config and a PgQueuer task: never a copied service or manager. A single-leg
universe names its fields `index_ticker`/`index_label` (so the frontend reuses `IndexPerfConfig`/
`PerformanceEntry` by alias, e.g. `type BondPerfConfig = IndexPerfConfig`); a two-leg one uses
`equity_*`/`bond_*`.

**Labels on the shared Configuration générale page must never collide.** The country-keyed
universes reuse the same codes (`fr`, `us`...), so each manager's per-row action labels carry the
universe noun (`configGenerale.ariaNoun.*`: "Modifier pays fr", "secteur", "prime",
"obligation"; regions have none). Static labels must differ too: "New X" buttons are "Nouveau
pays", "Nouvelle prime", "Nouvelle obligation". Before adding a manager, compare every per-row
and static label against the others: unit tests with non-overlapping fixture codes don't catch
a collision, only a live page (Playwright strict mode) does.

## Series storage and cache

Every series lives in one generic table, `macro_series_prices` (`series`, `date`, `value`,
unique on `(series, date)`, `series` is `String(40)`), decoupled from products and from the
universe tables: computations only see series-key strings. A long code once overflowed a
narrower column, which only a real Postgres `INSERT` caught (SQLAlchemy doesn't enforce
`String(n)` client-side): size a new key shape against the column, and test schema changes on a
throwaway Postgres (`.claude/rules/alembic-migrations.md`).

Universes never share series, even for the same ticker: each row fetches into its own key (a
small redundant fetch for fully independent tables). Distinct prefixes for one country
(`country_fr_equity`, `premium_fr_equity_yield`, `bond_fr_govt`) are easy to confuse when
reading rows by hand.

`macro_series_price_service.get_series` caches each series in memory (`series_cache`) under a
version token in `system_settings` (`macro.series_version`); `replace_series_prices` writes a new
token in the same transaction as the prices, so the backend drops its cache on the first read
after a worker sync. Only raw series are cached: ratios, quadrants and trailing performance are
computed per request. So:
- never write `macro_series_prices` any other way, or the backend keeps serving old values;
- `get_series` returns a read-only mapping shared by every caller: never mutate it;
- `tests/conftest.py` clears the cache before each test.

`compute_confidence` uses a plain float standard deviation: `statistics.pstdev` is exact and
took most of a quadrant request.

## Choosing a Yahoo ticker

Lasting rules from the ticker research behind every list:
- **Fetch history with explicit `period1`/`period2`, never `range=max`**: Yahoo silently
  downsamples `range=max` to about monthly points over long spans. The refreshes re-fetch full
  history every run, which also heals gaps and revisions.
- **Verify a ticker's chart history depth before adopting it**, with explicit `period1`/
  `period2` over several windows: some symbols return a live quote and metadata but one point of
  history, or none after a given year (a dead index, a `regularMarketTime` frozen in the past,
  `validRanges` collapsed to `["1d","5d"]`). A dead series shows as a ratio line flattening to a
  constant.
- **Cash-like assets need an accumulating share class**: the app reads only the unadjusted
  `close`, never dividends or `adjclose`, so a distributing money-market fund looks flat.
- **A ticker can be repurposed to track another index**: re-check what it tracks now (Yahoo
  `longName`, a fresh search), never an old citation.
- **A first "no data found" pass isn't authoritative**: search each candidate again (other
  listings, exchange suffixes) before excluding a country or asset.
- **FX crosses must be `{CCY}EUR=X` with real history**: some exist only as the reverse
  `EUR{CCY}=X`, which the app doesn't support, so such a currency is left out.
- **Inflation ratios use bond ETF prices, never yields**, in every region: a yield moves inversely
  to the price, so mixing them would flip the "below its moving average" reading between regions.

## Growth/inflation ratios (`GrowthInflationSection.tsx`)

Two "base 100" ratio charts with a rolling moving average, for a selected **region**: growth =
the region's equity index / oil, inflation = the region's government bond ETF / gold (oil and
gold shared by every region). A ratio below its moving average reads as a recession or
inflationary regime: a display convention, the backend interprets nothing. The legend spells out
the ratio with descriptive names ("CAC 40 / Pétrole (WTI)"), never raw tickers, which is why
`equity_label`/`bond_label` are required; a one-line interpretation of above/below comes from
i18n.

- `MacroRegion.code` is immutable: it prefixes the series keys, so renaming would orphan history.
- Oil/gold tickers and labels and the moving-average duration (one setting for every chart) are
  `SystemSetting` keys (`macro.ticker.oil`, `macro.ticker.gold`, `macro.ticker.oil.label`,
  `macro.ticker.gold.label`, `macro.ma_years`), edited as `SettingField`s in Configuration
  générale's "Indicateurs macro" card; `get_macro_settings(db)` returns them.
- `compute_ratio_indicator(db, numerator_series, denominator_series, ma_years)` knows nothing of
  regions. The moving average is a time-based O(n) sliding window, not a point count, because of
  holidays and gaps.
- `GET /api/indicators/growth|inflation?region=` (404 on an unknown region) returns both raw
  tickers and `numerator_label`/`denominator_label`; regions are CRUD on
  `/api/indicators/regions`.
- `app/tasks/macro_indicators.py` builds its fetch list from `list_regions(db)` plus oil and gold
  at run time. `POST /api/indicators/refresh` and `GET /api/indicators/sync-status` (`job_runs`)
  work like the universe refresh routes; the page has no refresh button (daily sync), shows
  "Dernière synchro" and refetches when a sync finishes.
- **Chart** (`RatioIndicatorChart.tsx`, see `.claude/rules/chart-zoom.md`): no Victory zoom
  container, `MIN_ZOOM_MS` floor, and presets anchored on the dataset's latest date
  (`data.dates[last]`), not `new Date()`, since the data only moves with the nightly sync.

## Growth/inflation quadrant classifier

Read-only: never writes `Pool.target_pct` or suggests a rebalancing action.
`classify_quadrant(growth_status, inflation_status)` maps the two above/below statuses to one of
4 regimes (`_QUADRANT_BY_STATUS` in `macro_indicators_service.py`); `compute_confidence(ratio,
moving_avg)` is an original heuristic (a z-score of the ratio-vs-MA deviation over historical
volatility, squashed by `tanh` into `[-1, +1]`). `compute_quadrant(db, region_code, ma_years)`
serves `GET /api/indicators/quadrant?region=`. `utils/quadrantContent.ts` holds
`QUADRANT_FAVORABILITY` (an original table, not copied from a proprietary source) and
`CATEGORY_ORDER`; `utils/portfolioAllocation.ts`'s `computeAllocationByCategory(holdings)` turns
holdings into those 4 categories' percentages.

**`QuadrantCard.tsx` takes `portfolioId` as an explicit prop, never from the URL.** The global
`/indicators` page renders it without one (a pure macro read). The portfolio-scoped "Contexte
macro" page (`MacroContextPage.tsx`, `/portfolio/:portfolioId/macro-context`) passes its route's
id, which adds the "Ton allocation" column; its region `FormSelect` has a visible label
(`macroContext.regionLabel`) and no outer card. The quadrant has nothing to do with the
rebalancing simulator and stays off the Rebalancing page.

## Bar-chart leaderboards

Every bar tab is a thin wrapper around `PerformanceSection.tsx` (data hook, sync-status hook,
query key refetched when that sync finishes, row-to-datum mapping, optional footer), drawn by
`PerformanceBarChart.tsx`; `types/indicators.ts`'s `PerformanceEntry` is the shared row shape.
Visible tab labels changed over time while code names stayed ("country", "sector"): don't rename
live tables or routes for a label.

- **Country equities** (`MarketPerformanceSection.tsx`, "Performance des actions"):
  trailing-1-year **EUR-adjusted** performance, `(index_latest × fx_latest) / (index_anchor ×
  fx_anchor) − 1`, multiplicative (a local move and an FX move compound; EUR rows skip FX).
  `asof()` and that math live in `performance_math.py`; a row with no point within
  `ASOF_TOLERANCE_DAYS` of today or of the anchor is excluded, not ranked on stale data. Only the
  top N (`country_perf.top_n`, `DEFAULT_TOP_N` 15) are shown. `index_label` names the index (two
  sources can track different indices for one country) in the tooltip and the manager.
- **Asset classes** (`SectorPerformanceSection.tsx`, "Performance des classes d'actifs"): the
  same math, every valid row, no Top-N.
- **Sovereign bonds** (`BondPerformanceSection.tsx`, "Performance obligataire"): the same math
  on one 10-year government bond product per country, no Top-N. `CAVEAT_CODES` lists countries
  whose product is real but not a pure local sovereign instrument; the tab shows a
  `bondPerformance.caveatNote` for them rather than excluding them.
- **Equity risk premium** (`EquityPremiumSection.tsx`, "Premium action"):
  `premium_pct = (1/trailingPE − bond_yield) × 100` per country, a point-in-time snapshot: no
  FX, no trailing window, no currency column. `trailingPE` and the bond `yield` come from the
  crumb-authenticated `quoteSummary` `summaryDetail` module (`yahoo_fetch.py`, see
  `.claude/rules/etf-holdings.md` for the crumb's `Accept` gotcha), have no date, and are stored
  as decimals (`1/trailingPE`, the raw yield) under `date.today()`; `asof()`'s tolerance absorbs
  a missed day. A leg that fails is skipped on its own and the country drops out at read time
  until both legs have data. `colorBySign` colours bars by sign from `BAR_COLORS` (a data
  palette, `theme/chartPalette.ts`); the other charts stay `BAR_COLORS.neutral`.

## Schedules

The daily Yahoo-hitting refreshes (macro indicators, then country, sector, equity premium and
bond performance) are staggered 15 minutes apart so they never fire together: add a new one
after the last slot. The `*_CRON` constants and their UTC rule are in `app/tasks/pgq_app.py`;
each also runs once at backend startup (see `.claude/rules/background-jobs.md`).
