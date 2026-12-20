# PIE Manager — Technical Guide

## Absolute rule: update documentation with code changes

**After every code change that impacts user-facing behaviour, installation, or architecture:**
1. Update `docs/INSTALLATION.md` and `docs/SAUVEGARDE.md` if installation or backup steps change
2. Update `README.md` if prerequisites, commands, or features change
3. Update `CLAUDE.md` or the matching `.claude/rules/*.md` file if architecture, key rules, or technical patterns change

Failing to update docs creates drift between code and documentation, which misleads future users and developers.

**This file holds only what applies whatever is touched; it must stay under 40,000 characters**
(CI's `Check CLAUDE.md size budget` step fails above that). Claude Code loads it in every session,
alongside the user's own global instructions, under one shared size limit. A lesson about one
subsystem goes into the path-scoped rule file for it (`paths:` frontmatter), created if none fits,
plus a line in the index below. Path-scoped rules load only once Claude reads a matching file:
before creating a new file in a subsystem, read its rule file first.

| Rule file | Covers |
|-----------|--------|
| `.claude/rules/cash-and-transactions.md` | cash wallets per currency, transaction ledger layout, linked fee lines, forex position adjustment, `balance_eur`/`balance_currency` running balances |
| `.claude/rules/performance-and-allocation.md` | the IRR/TWRR/monthly performance boundary (cash included), allocation % on invested value |
| `.claude/rules/frontend-architecture.md` | frontend dependency pins, the narrow-viewport sidebar, React and React Query patterns |
| `.claude/rules/frontend-test-tooling.md` | vitest performance and tooling |
| `.claude/rules/distribution.md` | the installer as a whole, Linux install, desktop window, startup progress, installer test coverage policy and running the Go tests in a container; links to the four files below |
| `.claude/rules/windows-launcher.md` | native Windows launcher, Store submission, bundled PostgreSQL, staging |
| `.claude/rules/macos-installer.md` | macOS install |
| `.claude/rules/win11-test-vm.md` | the local Windows 11 test VM |
| `.claude/rules/release-pipeline.md` | image publishing and scanning, install/upgrade CI tests, changelog |
| `.claude/rules/containers-and-backup.md` | container images, compose, database backup, PostgreSQL major-version bumps |
| `.claude/rules/background-jobs.md` | PgQueuer jobs and `job_runs` |
| `.claude/rules/alembic-migrations.md` | testing data migrations against a throwaway database |
| `.claude/rules/capital-gains.md` | capital gains and tax rules |
| `.claude/rules/rebalancing.md` | rebalancing simulation rules |
| `.claude/rules/transaction-import.md` | bulk Excel import |
| `.claude/rules/etf-holdings.md` | ETF look-through holdings |
| `.claude/rules/macro-indicators.md` | macro indicators and code-keyed CRUD universes |
| `.claude/rules/chart-zoom.md` | drag-to-zoom charts |
| `.claude/rules/ui-colors.md` | colours and styles |
| `.claude/rules/github-actions-ci.md` | workflow files and Dependabot |

**Never hardcode a snapshot count** (test case count, function count, "N tests pass in Xs")
in this file. These numbers drift the moment more code is added and nobody reliably comes
back to update them. Distinguish:
- **Fixed policy/threshold values** (100% coverage rule, port numbers, interval configs) —
  targets/config, not measurements of current state. Fine to hardcode.
- **Snapshot counts of current codebase size** (how many tests exist, how long a suite takes) —
  will drift. Point to a command instead (`pytest --collect-only -q`, `npx vitest list`,
  `go test ./... -cover`), or state the qualitative fact only.
- **Immutable historical facts** ("all 10 occurrences were fixed in this bug fix") — describe a
  one-time past event, not an ongoing metric. Fine to hardcode.

## Absolute rule: 100% test coverage

**Absolute rule**: every code change or new feature must be accompanied by tests ensuring 100% coverage of the modified/added code. Never commit code without its tests.

- Backend: `cd backend && python -m pytest tests/ --cov=app --cov-report=term-missing --cov-branch -q`
- Frontend: `cd frontend && npm test` (must exit 0)
- Installer (Go): `cd installer && go test ./... -cover` — covers all pure utility functions (no Go
  on the host: run it in a container, see `.claude/rules/distribution.md`)
- Pre-commit real-data scan: `cd scripts/git-hooks && python -m pytest test_real_data_scan.py --cov=real_data_scan --cov-branch`
- Use `db_session.flush()` (never `commit()`) in test fixtures
- Don't decorate backend tests with `@pytest.mark.asyncio`: `pytest.ini` sets
  `asyncio_mode = auto`, which runs every `async def test_*` already. 934 redundant marks
  were removed in one pass.
- For PgQueuer tasks (`app/tasks/pgq_app.py`): exercise the `@pgq.schedule`/`@pgq.entrypoint`
  handler directly via `PgQueuer.in_memory()` (see `test_pgq_app.py`) — real Postgres for
  `job_runs` writes, no reason to mock straightforward DB code
- Those in-memory tests never start the real `pgq run` CLI. `ci.yml`'s `integration-tests` job
  has a smoke step that starts the worker for 15s, after `alembic upgrade head`, and fails if it
  exits. It exists because typer 0.29 broke `pgq run` at startup on Python 3.14 while every test
  stayed green (janbjorge/pgqueuer#1097, fixed in pgqueuer 2.1.0). It also fails when a pgqueuer
  bump needs a schema change no Alembic revision applies yet (see `.claude/rules/background-jobs.md`).

### Installer test coverage policy

The Go installer splits into fully testable pure logic (100% covered) and intentionally
untestable process/OS glue (covered by CI smoke tests, never by mocking `podman`/`exec.Command`).
The per-function split and the installer file layout are in `.claude/rules/distribution.md`
("Installer test coverage policy"), the native Windows launcher's in `.claude/rules/windows-launcher.md`.

## Absolute rule: refactor after every change

**After every code change** — bug fix, feature, or refactor — scan both the modified code and its tests for improvement opportunities before committing:

1. **Code**: duplicated logic? extract a helper. Long function? split it. Magic constant? name it.
2. **Tests**: duplicated setup? share a fixture. Identical assertions? parameterise. Obscure name? rename.
3. **Coverage**: re-run coverage after refactor — must still be 100% statements, branches, functions, lines.

The goal is a codebase where every commit leaves the code *cleaner* than before the change, not just correct. Small refactors done continuously prevent large debt from accumulating.

## Overview

Multi-account investment portfolio tracking app (Portfolio 1 + Portfolio 2).
All data entry goes through the UI — the one deliberate exception is the bulk Excel import
(see `.claude/rules/transaction-import.md`), which itself funnels through the same
create-transaction code path as manual UI entry.

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19 + TypeScript + PatternFly 6 + TanStack Query v5 + Vite |
| Backend | Python FastAPI + SQLAlchemy 2.0 async + PgQueuer |
| Database | PostgreSQL 19 |
| Deployment | **Podman** Compose (never Docker) |
| Containerfiles | `Containerfile` (never `Dockerfile`) |

Frontend dependency pins (PatternFly, recharts, react-charts) and the sidebar fix: see
`.claude/rules/frontend-architecture.md`.

## Mandatory conventions

- **Code in English** — all source code, variable names, function names, comments, commit messages, and PR descriptions MUST be in English. Exception: README.md and user-facing documentation files may be in French. The UI itself is translated via i18n (fr/en/es).
- **Podman only** — never use `docker` or `docker-compose`
- **Containerfile** — never Dockerfile
- Volumes with `:z` flag for SELinux (Fedora) — silently ignored on macOS/Windows
- Frontend port: 5173 (Vite dev) / proxied through HAProxy in prod
- Backend port: **8000** (internal only in prod — not exposed, accessed via HAProxy)
- HAProxy internal port: **8080** (not 80 — rootless Podman cannot bind privileged ports < 1024)
- **Library/framework APIs**: when searching for solutions involving a library or framework component, always check the official component documentation website first — never guess API signatures or behavior from memory.
- **Destructive action confirmation**: never use `window.confirm()` — use the reusable `<ConfirmModal>` component (`frontend/src/components/ConfirmModal.tsx`) so confirmation dialogs match the PatternFly design system.
- **SPDX license header on every source file** — every `.py`/`.ts`/`.tsx`/`.go` file must start with
  `SPDX-License-Identifier: AGPL-3.0-or-later` (right after a shebang or a Go `//go:build` block,
  otherwise as line 1). This is GNU's own recommended practice so the license travels with a file
  even if it's copied out of the repo — the root `LICENSE` file alone doesn't. Applied repo-wide
  in one pass; new files must carry it from creation.

## UI language (French/English/Spanish)

The masthead's FR/EN/ES switcher (`components/LanguageSwitcher.tsx`, on every layout in `app/`)
changes the language; `i18n/language.ts` keeps the choice in localStorage (`pie-language`,
French by default) and tags `<html lang>`. `App` remounts its tree on a change, so memoised
labels and charts rebuild in the new language. Rules:
- No hardcoded UI string: every label, title, aria-label, placeholder and error fallback goes
  through `t()` (`Trans` for text with markup), with the key in `fr.json`, `en.json` and `es.json`.
  `i18n/locales.test.ts` fails on a key missing from any file (French is the reference), an empty
  value, mismatched `{{placeholders}}`, or a literal `t('...')` key absent from the files. A new
  language: add it to `SUPPORTED_LANGUAGES`/`LOCALES` (`i18n/language.ts`), to the resources in
  `i18n/index.ts` and to `OTHER_LOCALES` in `locales.test.ts`, plus `app.languages.<code>` in
  every file.
- No `'fr-FR'` literal: format through `utils/format.ts` (`formatNumber`, `formatLocaleDate`,
  `formatLocaleTime`, `formatEUR`...), which reads the locale (`fr-FR`/`en-GB`/`es-ES`) at call time.
  en-GB and es-ES keep day/month/year; date inputs (`FrDatePicker`) always use dd/mm/yyyy.
  Never `toFixed` or a literal `%`/`€` in a displayed figure (`formatPct`, `formatRatePct`,
  `formatSignedEUR`, `formatCompactEUR`), nor a raw ISO date (`formatDate`). A signed,
  sign-coloured gain goes through `components/PvCell.tsx`.
- Values the backend stores in French (`Actif`, `Or physique`, `Courtage`, `Achat`...) are never
  translated, only their display, via `utils/valueLabels.ts`.
- Backend errors carry `detail = {"code", "message", "params"}` (`app/core/errors.py`:
  `api_error` in routers, `ApiError` in services). `code` is `<area>.<snake_case>`, translated
  under `apiErrors.<code>` with `params` filling its `{{placeholders}}`; `message` is the English
  fallback. Show them through `utils/errors.ts`'s `extractApiErrorMessage`, never by reading
  `detail` directly. `tests/test_api_error_codes.py` fails on a code missing from any locale file it finds.
  A list of per-item messages (the bulk import's row errors) uses the same shape: build each item
  with `error_detail`, show it with `translateCodedDetail`.
- Percentages go through `formatPct1`/`formatPct2` (a space before `%` in French and Spanish, none
  in English); a translation that writes the `%` itself gets the bare number from
  `formatPctNumber1`, never `formatPct1(...).replace(' %', '')`.

## Key commands

```bash
# Development — start all services (the backend applies migrations on start)
podman-compose up -d

# Rebuild the backend image after a change, and recreate the containers that use it
# (--build alone keeps the running containers on the old image)
podman-compose up -d --build --force-recreate backend pgq-worker

# Logs
podman logs pie-manager-dev_backend_1

# Access the dev DB
podman exec pie-manager-dev_postgres_1 psql -U pie -d pie_db
```

**Use `podman-compose` (hyphen), never `podman compose` (space), for the dev stack.** The
space form hands off to whatever compose provider is on `PATH`; on a machine that has a
`docker-compose` binary but no Docker daemon it fails with "Cannot connect to the Docker
daemon". The installer picks its own compose command per platform (`detectComposeCmd`), so
end-user docs for the production install are a separate matter.

**Dev containers are `pie-manager-dev_*`; `pie-manager_*` belongs to the production install**
(`~/.local/share/pie-manager/`, see the `name:` keys in both compose files).

**`pie-manager_postgres_1` holds real personal portfolio data — never experiment against it.**
Beyond a read-only `SELECT`, use an isolated throwaway container instead (see
`.claude/rules/alembic-migrations.md`). Exception: a one-time manual correction after the
user has explicitly confirmed the target value (e.g. fixing one wrong `account_cash_balances` row).
Run throwaway containers with `--rm` or remove them with `podman rm -fv`: the `postgres` image's
`VOLUME` gives each container an anonymous volume holding the whole data directory, which a plain
`podman rm -f` leaves behind (114 of them had piled up by 2026-12-19).

### Removing a single container fails with "has dependent containers"

When swapping one container for a locally-built image (e.g. testing a fixed `backend`/`worker`
image before publishing it), `podman rm` on that one container can fail:
```
Error: container ... has dependent containers which must be removed before it: ...
```
This happens because `frontend`/`haproxy` share `backend`'s network namespace under
`podman-compose`'s default networking — removing `backend` alone is blocked by its dependents.

**Fix:** remove all related containers together (dependents first: `frontend`, `haproxy`, then
`backend`/`worker`), then recreate each individually with an explicit
`--network pie-manager_default` (and `--network-alias <service-name>` for containers other
services reach by name) instead of relying on `podman-compose`'s implicit shared-netns behavior.

**Image cleanup** — use targeted removal of old pie-manager versions only, never
`podman image prune -af`, which would delete images from other projects on the machine.

**Fedora/RHEL short image names** — always use fully qualified names
(`docker.io/library/postgres:19-alpine`) to avoid "short-name resolution enforced" errors in
non-interactive contexts.

**Ad hoc container smoke tests (`podman run -p ...` outside compose) — see the global
`~/.claude/rules/podman-pasta-dual-stack-networking.md` rule**: use `curl -4`/`127.0.0.1`,
never bare `localhost`, or a healthy Vite dev server can look unreachable
(`Connection reset by peer`).

**Never `chown`/change ownership inside a container that has this repo (or any real working
directory) bind-mounted, under rootless Podman.** Rootless Podman remaps container UIDs to a
host subuid range (`/proc/self/uid_map`) — a `chown` run *inside* the container against a
bind-mounted path is not container-local, it's a real host-side chown through that mapping.
Confirmed live: mounting this repo into a throwaway `golang:1.23-alpine` container to test-run
Go code (Go isn't installed on this machine) and running `chown -R tester /repo` inside it to
drop root for a test re-owned all ~93k files on the host to an unrelated subuid, breaking `git`
outright ("detected dubious ownership") until fixed with `podman unshare chown -R 0:0 <path>`
(re-enters the same UID mapping, so `0:0` there resolves back to the host user). If a container
run needs a non-root user against a bind-mounted real directory, either mount a scratch
copy/tmpfs instead of the real path, or use `--userns=keep-id` so the container's non-root user
already maps 1:1 to the host caller instead of chowning anything.

## Key data model

### Broker / Account distinction (critical)

- **`brokers`** — global entity per financial institution (Degiro, IBKR, Revolut…)
  - Holds shared config: commissions, allowed_tickers, FX params, color, `is_cto`
  - `is_cto` decides which brokers count toward realized capital gains (`fiscal_service.py` filters on
    it) and feeds the Tax page disclaimer's broker list — set from the broker create/edit modal
    in Configuration générale, never by hand in the DB (issue #172)
  - One record per real broker (e.g. a single "Degiro" row for both Portfolio 1 AND Portfolio 2)
  - API: `GET/POST/PUT/DELETE /api/brokers/`. The broker popup (`hooks/useBrokerEditor.ts`) saves in
    one request, all or nothing: POST with every field, or PUT `/{id}` with only the changed
    ones (trading settings and `portfolio_ids` included, one transaction)
  - Python model: `app.models.broker.Broker`

- **`portfolio_accounts`** — join table Broker × Portfolio = the "Account", key
  `(portfolio_id, broker_id)`. Its cash lives in `account_cash_balances`, see "Cash wallets per
  currency" in `.claude/rules/cash-and-transactions.md`.

- `portfolios` — portfolios (Portfolio 1 / Portfolio 2, separate tax households)
- `transactions` — all transactions (Actif/Frais/Revenu)
  - `account_id` FK → `brokers.id` (column name kept for compatibility)
  - `linked_transaction_id`: nullable self-referencing FK
  - `operation`: nullable, `Achat`/`Vente`/`Attribution` — sub-classification for `type='Actif'`
    (see "Product/Transaction typology" below)
- `products` — financial instruments — see "Product/Transaction typology" below for the
  `category`/`instrument_type`/`fee_type` fields
- `pools` — investment strategies (Offensive/Defensive)
- `pool_products` — pool ↔ ticker association
- `asset_prices` — historical prices (yfinance + manual)
- `daily_snapshots` — daily valuation snapshot: `total_eur` = invested (pools), `cash_eur` = cash
- `monthly_snapshots` — monthly snapshot with performance/index

## Product/Transaction typology

`Product.category` is deliberately coarse: exactly `Actif` (any financial instrument,
including cash) or `Frais` (fee line item). It is **not** an instrument-type field — do not
add checks like `category == "Cash"` or `category == "Manuel"` anywhere; those values no
longer exist. Two dedicated sub-classification fields carry that detail instead:

- `Product.instrument_type` (nullable, meaningful when `category='Actif'`): `ETF` /
  `SICAV/FCP` / `Action` / `Obligation` / `Or physique` / `Cash`. This is what all
  business logic now checks — `product.instrument_type == "Cash"`,
  `product.instrument_type == "Or physique"` — never `category` for this purpose.
- `Product.fee_type` (nullable, meaningful when `category='Frais'`): `Courtage` /
  `Tenue de compte` / `Intérêts négatifs` / `Bourse` / `TTF` / `Impôts` / `Conversion`.
  `TTF` is specifically the French Financial Transaction Tax (`FRAIS.TTF.EUR`); generic
  tax/duty tickers (`FRAIS.TAXE.EUR`/`FRAIS.TAXE.GBP`) are `Impôts`, a distinct value — do
  not conflate the two. This **supersedes, for Products, the old "typed tickers"
  convention** below — `fee_type` is now the queryable classification; the ticker itself no
  longer needs to encode the fee nature for reporting purposes (though existing fee tickers
  like `FRAIS.TAXE.EUR` / `FRAIS.COURTAGE.EUR` are kept as-is and just got a matching
  `fee_type`).
- `Transaction.operation` (nullable, meaningful when `type='Actif'`): `Achat` / `Vente` /
  `Attribution`. `Attribution` is a share grant — `unit_price` defaults to 0 but stays
  editable (some grants carry a fair-value price worth recording), while courtage/TTF are
  always forced to 0 and locked (a grant never incurs a brokerage commission). The
  auto-commission estimate (`estimateTradeFees` in `utils/transactionFormRules.ts`, called by
  `hooks/useTransactionForm.ts`'s `estimateFees` effect event) must skip entirely for
  `operationType==='grant'`, not just disable the courtage/TTF inputs — it
  used to compute courtage from the trade amount regardless of operation type, so typing a
  non-zero grant price produced a spurious commission estimate. The existing WACOP formula
  in `pv_service.py` already dilutes CUMP correctly whether the recorded cost is zero or
  not, so `operation` itself is purely descriptive/UI-facing; no business logic reads it.

**Cash is a financial asset in this app** — `LIQUIDITE.EURO`, `LIQUIDITE.USD`, `JPYEUR=X`
etc. all have `category='Actif', instrument_type='Cash'`. There is no separate "Cash"
category value.

Linked fee lines (issue #173) and the `FRAIS.*` ticker regression: see
`.claude/rules/cash-and-transactions.md`.

## Transaction conventions

- **Buy**: `quantity < 0`, `total_amount < 0`
- **Sell**: `quantity > 0`, `total_amount > 0`
- **Cash instrument_type** (`LIQUIDITE.EURO`, `JPYEUR=X`, any `instrument_type='Cash'`
  product): **inverted** — deposit/acquire = `quantity > 0`, withdrawal/reduce =
  `quantity < 0`. Covers both a direct account balance (LIQUIDITE.EURO) and a forex
  position (JPYEUR=X) — the sign convention is the same for both, only the UI differs
  (see below).
  - Deposits/withdrawals go through the "Dépôt/Retrait" type: the user picks one of the
    account's wallets (`brokerWallets`), which sets the `LIQUIDITE.<CUR>` ticker
    (`cashTicker`) and currency, and types the broker's rate for a non-EUR wallet. LIQUIDITE.*
    products are never offered in the Actif ticker list.
  - No currency is hardcoded in the Transactions page: the row tint and the legend come from
    `utils/currencyColors.ts` (any ISO code gets a color, the legend lists the currencies the
    transactions actually use), and the deposit amount label names the selected wallet.
  - The withdrawal-fee auto-fill counts this month's withdrawals from every wallet of the
    account and only proposes its EUR fee when the account holds EUR cash (issue #186).
  - For a forex position where currencies differ (e.g. JPYEUR=X on a EUR account), the same
    Deposit/Withdrawal toggle still applies via `isCashDirectDeposit` in practice, since
    `Product.currency` for these tickers is stored as `EUR` (the reference currency), not the
    held foreign currency — see `tickerChangeFields` in `utils/transactionFormRules.ts` (used by
    `hooks/useTransactionForm.ts`'s `handleTickerChange`).
- **Or physique instrument_type** (OR.PHYSIQUE, SICAV BNP): `price` = total value (not unit
  price), counted only while the position is held (`position_value_eur`, `compute_pool_values`):
  a sold-out position keeps its last price but is worth nothing
- **Fees**: typed tickers — `FRAIS.TAXE.EUR`, `FRAIS.COURTAGE.EUR`, etc., now paired with a
  `fee_type` on the Product (see "Product/Transaction typology" above). Do not add a
  `subcategory` field on `Transaction` — that was tried and reverted (see "Fee subcategory"
  design decision below); the typing lives on `Product`, not `Transaction`.

## Service layer boundaries

**Prices, FX rates and pool values have one public home each** (never import a `_private`
helper across modules, and never import a router from a service):
- `price_service`: `get_latest_prices`/`get_latest_price_rows` (optionally `as_of` a date),
  `get_spot_rates`, `to_eur`, and the stored price rows themselves (`list_prices`, `upsert_price`).
- `valuation_service.load_pool_values(db, portfolio_id, as_of=None)`: the single pool-valuation
  pipeline used by the dashboard, rebalancing and daily snapshots.
- `twrr_service.compute_twrr_report` (the Performance page's TWRR series),
  `tri_service.compute_tri` (IRR), `pv_service.compute_capital_gains_by_account` (loads the
  portfolio's transactions once for several accounts, used by the Tax page).
- `holdings_service.list_priced_holdings(db, portfolio_id, as_of=None)`: the Positions page,
  live or at a past date; `accounts_summary_service.build_accounts_summary`: the Comptes page.
  Routers only parse parameters, call these and map the result to their response schema.

**No router touches the database directly.** Every query and write lives in a service
(`broker_service`, `product_service`, `portfolio_service`, `pool_service`, `fiscal_service`,
`snapshot_service`, `settings_service`, `health_service`, `price_service`, `transaction_service`,
`macro_indicators_service`...). A numeric setting is read through `settings_service`'s
`get_float_setting`/`get_int_setting` (default on an unset, unparsable or out-of-range value),
never parsed by hand. An `async def` route never calls blocking code (`subprocess.run`,
`time.sleep`) directly: it goes through `asyncio.to_thread` (see the backup routes), otherwise
it freezes every request, health checks included. A router keeps parameter parsing, the 404 (a service lookup
returning `None`, then `api_error(404, ...)`), the transaction boundary (`commit`/`refresh`, and an
`except IntegrityError` → 400 where one exists) and the mapping to its response schema. A service
raises `ApiError` for a business-rule refusal, never `HTTPException`, and never imports a router.

## Health check endpoint

- `GET /api/admin/health` — returns `{"status": "healthy"}` (200) or 503 if DB unreachable
- Used by HAProxy active health check (`option httpchk`, `http-check send meth GET uri /api/admin/health`)
- HAProxy probes every 2s (`inter 2s rise 2 fall 3`) independently of incoming requests
- HAProxy config: `parse-resolv-conf` reads DNS from `/etc/resolv.conf` (portable across Docker/Podman)
  + `resolve-prefer ipv4` prevents dual-stack IPv6 issue in rootless Podman
  + `init-addr libc,none` allows HAProxy to start before backend is up

## UX design decisions — do not revisit

### Exchange rate (exchange_rate) — mandatory manual entry

**Decision: never pre-fill exchange_rate from asset_prices or a market feed.**

The exchange rate applied to a transaction is the **contractual** rate provided by the broker
at execution time. It includes the broker's spread, implicit fees, and depends on the exact
execution time. It differs from the market rate displayed in asset_prices.

→ The user always enters the rate explicitly provided by their financial institution.
→ This is intentional and does not constitute a UX improvement to implement.

**Nuance (issue #186): an on-click "Taux BCE du jour" button may *propose* a rate, never
pre-fill one.** Under any non-EUR rate field (a trade, or a Dépôt/Retrait on a foreign-currency
wallet), `EcbRateButton` calls `GET /api/prices/ecb-rate?currency=&date=` (`ecb_service.py`, ECB
Data Portal `EXR` series),
which returns the ECB reference rate of the transaction date or the last business day before it,
inverted to the app's "EUR per unit" convention and kept to 6 significant digits. It fills the
field only when clicked and shows which ECB date it used. It exists for the rows a broker
statement gives no rate for (e.g. converting a foreign-currency fee for the tax return); when the
statement shows a rate, that rate wins. The backend returns 404 for a currency the ECB doesn't
publish, 502 when the ECB is unreachable, 400 for a future date.

### Stale cash balance alert — obsolete improvement

**Decision: do not implement.**

All transactions go exclusively through the UI → `cash_service` (`apply_transaction_cash`/
`move_wallet`) is the only update path → desynchronization **between two competing update
paths** is impossible in the current workflow.

→ Do not re-propose an alert for that specific scenario (e.g. a stale-import-vs-UI mismatch).

**This does not mean a stored cash balance can't be wrong.** A single-path *logic* bug can still
corrupt it — confirmed for real: Revolut/Portfolio 1's balance read a negative amount against a
user-confirmed real balance, caused by forex-position transactions contaminating the EUR balance inside the
update path itself (see "Transaction running-balance display" in
`.claude/rules/cash-and-transactions.md` for the fix and the manual one-time correction). If a *different* kind of staleness/correctness concern is raised in the
future (not the two-path desync this decision rejects), evaluate it on its own merits rather than
citing this decision as blanket proof the balance is always trustworthy.

### Fee subcategory on Transaction — design decision: DO NOT IMPLEMENT

**Retained convention: typed tickers for fees, classified via `Product.fee_type`.**

`Frais` type products use explicit tickers that encode the nature of the fee:
`FRAIS.TAXE.EUR`, `FRAIS.COURTAGE.EUR`, `FRAIS.GARDE.EUR`, etc. — and each such Product now
also carries a `fee_type` (Courtage/Tenue de compte/Intérêts négatifs/Bourse/TTF/Impôts/Conversion,
see "Product/Transaction typology" above) for structured querying.

A `subcategory` field on `Transaction` was implemented then **removed** as redundant with
the typed-ticker convention. Do not reintroduce it — this decision still stands even after
adding `fee_type`, because `fee_type` lives on `Product`, not `Transaction`. A fee's type is
a property of *what it is* (the product/ticker), not of the individual transaction row.

→ To distinguish fee types: use different tickers + `Product.fee_type`, never a field on
`Transaction`.

## Test environment

### Backend tests

Backend tests require a running PostgreSQL instance.

**Never point `DATABASE_URL` at a compose `postgres` service.** `conftest.py`'s `engine`
fixture does `drop_all()`/`create_all()`/`drop_all()` unconditionally, which would wipe the dev
database (`pie-manager-dev_postgres19_data`, which `real_data_scan.py` reads) or the production
one (`pie-manager_postgres19_data`, real personal data); the `name:` keys keep the two apart.
Volumes named `*_postgres_data` are the PostgreSQL 18 copies kept after the migration to 19. Use
CI (`ci.yml`'s `integration-tests` job, fully isolated) or a manually-named, differently-ported
throwaway `postgres:19-alpine` container.

**Match CI's Python version (3.15) when testing locally in a container — mismatches
silently under-report coverage, they don't fail.** Verified: running the exact same tests
against the exact same DB under Python 3.12 (with 3.14 elsewhere identical — same
`coverage`/`greenlet` versions) dropped `app/api/routers/transactions.py` from 100% to 47%,
while pure-sync files were unaffected. The cause is greenlet-crossing async DB code (every
`await db.execute(...)`) not registering with coverage.py's tracer consistently across
Python minor versions.

### Frontend tests

Frontend tests run entirely in-process with jsdom — no server required.

```bash
cd frontend
NODE_OPTIONS='--max-old-space-size=8192' npx vitest run --reporter=dot
```

**Expected noise: `Error: <message>` lines from the App.test.tsx ErrorBoundary tests.**
jsdom reports an error thrown inside a React component through its own internal event-dispatch
"virtual console", a separate channel from `console.error` — so it prints even though those
tests already mock `console.error` to suppress React's own dev-mode logging. Not a real failure; the suite still exits 0 with every test green. Confirmed via
`--reporter=verbose`: the trace points at `App.test.tsx`'s mocked `RebalancingPage` throw, not
an unhandled error elsewhere.

## Security / secrets and personal data

**The repository is public** — apply this rule to every commit, not just new ones.

Never commit:
- `.env` (DB passwords, API keys)
- **Real names of portfolio owners** — use "Portfolio 1", "Portfolio 2" in code, tests, and documentation
- **Real financial data** (.dump/.sql dumps, CSV exports, screenshots with amounts)
- Any personal document (analyses, specs, project notes)

**Test fixtures, examples and comments use invented values, always.** When a bug found on real
data becomes a regression test, keep its shape (signs, currencies, the order of rows, the
rounding at stake) and invent every date, quantity, price, rate and balance; never copy them from
the database, even rounded. Describe such changes neutrally in commits and PRs ("refresh fixture
values"), never as a removal of real data.

`.gitignore` blocks `.env`/`.env.local`/`*.dump`/`*.sql`/`*.csv` from ever being tracked, but that
only covers files matching those patterns — it does nothing for a real name or figure typed
directly into a test fixture, comment, or doc. That gap is exactly how a past commit leaked the
real portfolio-owner names into `backend/tests/test_transactions.py` and this file itself; a
later commit removed them from the tree, but the original commit stayed fully visible in this
public repo's history for months (a plain removal commit never erases history — only a real
rewrite does). **Fixed 2026-10-09** via `git filter-repo --replace-text` across every branch and
all 42 affected release tags (every hash from that point forward changed; see `git log --grep
'scrub remaining real'` for the rewritten commit). History was rewritten again on 2026-12-17
(commit author email moved to the GitHub noreply address), so every hash changed once more.

**A rewrite doesn't reach the pull request refs.** Every PR keeps a `refs/pull/<n>/head` that no
one, the repo owner included, can move or delete, and it keeps that commit and all its ancestors
reachable for as long as the PR exists, so garbage collection never removes them. After the
2026-12-17 rewrite, the 203 PRs opened before it still exposed the old history (their "Files
changed" tab, `git fetch origin 'refs/pull/*/head'`). Only GitHub Support can drop those refs and
purge cached commit views (requested on 2026-12-17). Commits no PR references stay readable by SHA
until GitHub's own garbage collection, with no guaranteed delay. Text in PR and issue bodies or
comments is untouched by both, so check it separately (each edit revision too: only the repo owner
can delete one, from the "edited" menu).

**`scripts/git-hooks/pre-commit`** is a local safety net for this specific, already-confirmed
gap: it blocks a commit whose staged diff contains a known real portfolio-owner name (checked
via a SHA-256 hash of each word, never the plaintext name itself — stored in this hook file is
the hash alone, so the protective script can never itself become another leaked copy) or stages
a `.env`/`.dump`/`.sql`/`.csv` file directly. It is a denylist of already-known-real identifiers,
not a general PII/secret scanner — a genuinely new leak of a different kind still relies on this
same review discipline. Enable it once per checkout: `git config core.hooksPath scripts/git-hooks`.

The hook also runs `scripts/git-hooks/real_data_scan.py` on the staged diff. It queries the local
dev database (`pie-manager-dev_postgres_1`, read-only; `PIE_DEV_DB_CONTAINER` overrides the name)
at commit time and blocks a real transaction whose values appear together within a few added
lines, or a real manual price, wallet balance or snapshot value on its own. The thresholds are in
`specific_enough`. The script holds no data, so it is safe in this public repo. It warns and lets
the commit through when the database isn't running: start it (`podman-compose up -d postgres`)
before committing fixture changes. Its tests (`test_real_data_scan.py`) run in `ci.yml`'s
`integration-tests` job, at 100% coverage like the backend.

## Test locations and CI/CD

(Coverage *policy* is defined in "Absolute rule: 100% test coverage" above — this section
is just the map of where tests live and which CI job runs them.)

- Backend: `backend/tests/` (pytest + pytest-asyncio) — run `pytest --collect-only -q` for the current count
  - `test_transactions_crud.py`, `test_transactions_fees.py`,
    `test_transactions_fractional.py` (split by concern from a single former
    `test_transactions.py`), `test_portfolios.py`, `test_accounts_crud.py` — CRUD
  - `test_transactions_cash_balance_wallet.py` (which rows move the EUR wallet),
    `test_transactions_balance_eur_auto_calc.py`, `test_transactions_balance_eur_propagation.py`,
    `test_transactions_balance_currency_create.py`, `test_transactions_balance_update.py` —
    running balances; their one-account setup is `tests/account_setup.py`'s `add_account`
  - `test_accounts_summary.py`, `test_accounts_summary_forex.py`,
    `test_accounts_trading_settings.py` — broker summary and broker settings endpoints
  - `test_cash_wallets.py` — cash wallets per currency (issue #186, `cash_service.py`)
  - `test_pv_service.py` — WACOP and capital gains calculation
  - `test_rebalancing_service.py` — rebalancing logic (pure Python, no DB)
  - `test_price_sync.py` — Yahoo Finance price sync (httpx mocks, no DB); it and the
    `test_*_task.py` files share their engine/session and httpx mocks from `tests/task_mocks.py`
  - `test_snapshots_list.py`, `test_snapshots_twrr.py`, `test_snapshots_twrr_positions.py`
    — the /api/snapshots endpoints (shared setup in `tests/snapshots_setup.py`)
  - `test_products_router.py`, etc.
- Frontend: `frontend/src/**/*.test.{ts,tsx}` (vitest) — run `npx vitest list` for the current count
  - Test helpers: `frontend/tests/utils/` (outside `src/`)
- CI/CD: `ci.yml` job `validate` runs TypeScript + vitest + coverage (no DB); `ci.yml` job
  `integration-tests` runs full pytest with ephemeral PostgreSQL.

**Workflow hardening rules** (apply to any new step or workflow):
- Pin every action to a full commit SHA with its tag as a comment (`@<sha> # v7.0.1`);
  Dependabot's `github-actions` entry bumps both.
- Each workflow sets `permissions: contents: read` at the top, since the repository default
  token is read-write; only a job that publishes a release raises its own permissions.
- `actions/checkout` uses `persist-credentials: false`, except in the release job that
  pushes `CHANGELOG.md`.
- The Go version lives only in the two installer `go.mod` files; `setup-go` reads it with
  `go-version-file`. Keep both modules on the same supported Go release.

**Expected noise in `integration-tests`' Postgres service container**: `WARNING: no usable
system locales were found` (Alpine ships no locale data, Postgres falls back to `C`, harmless —
no locale-sensitive collation in this app's schema/queries) and `initdb: warning: enabling
"trust" authentication for local connections` (initdb's default for local Unix-socket
connections when only `POSTGRES_PASSWORD` is set; the ephemeral, network-isolated CI container
is torn down at job end, never exposed). Both come from `postgres:19-alpine`'s own `initdb`
bootstrap, not this repo's config — not something to fix.

Also expected: `ERROR: duplicate key value violates unique constraint
"uq_fiscal_carry_forward_portfolio_year"`. Postgres always logs a constraint violation at
`ERROR` level before SQLAlchemy raises `IntegrityError` to the caller — a test deliberately
exercises the fiscal carry-forward create endpoint's duplicate-entry path, which
`fiscal.py`'s `except IntegrityError` converts into a clean `400`. The database confirming a
business rule (one carry-forward entry per portfolio per tax year) is enforced, not a bug.
