# PIE Manager — Technical Guide

## Absolute rule: update documentation with code changes

**After every code change that impacts user-facing behaviour, installation, or architecture:**
1. Update `docs/INSTALLATION.md` and `docs/SAUVEGARDE.md` if installation or backup steps change
2. Update `README.md` if prerequisites, commands, or features change
3. Update `CLAUDE.md` if architecture, key rules, or technical patterns change

Failing to update docs creates drift between code and documentation, which misleads future users and developers.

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
- Installer (Go): `cd installer && go test ./... -cover` — covers all pure utility functions
- Pre-commit real-data scan: `cd scripts/git-hooks && python -m pytest test_real_data_scan.py --cov=real_data_scan --cov-branch`
- Use `db_session.flush()` (never `commit()`) in test fixtures
- For PgQueuer tasks (`app/tasks/pgq_app.py`): exercise the `@pgq.schedule`/`@pgq.entrypoint`
  handler directly via `PgQueuer.in_memory()` (see `test_pgq_app.py`) — real Postgres for
  `job_runs` writes, no reason to mock straightforward DB code
- Those in-memory tests never start the real `pgq run` CLI. `ci.yml`'s `integration-tests` job
  has a smoke step that starts the worker for 15s and fails if it exits. It exists because
  typer 0.29 broke `pgq run` at startup on Python 3.14 while every test stayed green
  (janbjorge/pgqueuer#1097, fixed only in pgqueuer 2.1.0). `typer` stays pinned below 0.29 in
  `requirements.txt` (and ignored in `dependabot.yml`) until pgqueuer is on 2.1+ (#193).

### Installer test coverage policy

The Go installer (`installer/`) splits into **fully testable** (pure logic, 100% covered) and
**intentionally untestable** (real process/OS interaction, covered by CI smoke tests, never by
mocking `podman`/`exec.Command`). Apply the same split to any new installer code.

**`installer/` (container-based, Linux/macOS):**
- Fully testable, in the untagged files shared by Linux/macOS (see "Installer structure" below and
  `.claude/rules/distribution.md`): `findAvailablePort`, `readAppPort`, `readInstalledVersion`,
  `updateEnvPort`, `detectComposeCmd`, `copyFile`, `githubLatestAssetURL`, `downloadFile`,
  `composePostgresMajor`, `composeImageRef`, `postgresMajorMismatch` (the PostgreSQL
  major-version mismatch guard, see `.claude/rules/containers-and-backup.md`),
  `writeInstallConfig`, `selfUpdateBinary`, `shouldRemoveImageTag`. Each file's tests sit in its
  `<file>_test.go` (`//go:build linux`). `pullImages` pre-pulls the exact Postgres and HAProxy
  references (tag + `@sha256:` digest) parsed from the embedded `compose-prod.yaml` by
  `composeImageRef`, never a hand-written tag: a floating tag like `haproxy:alpine` pulled an
  image compose never started, while the pinned one was fetched again at `compose up`.
- Untestable (exec `podman`/OS directly — covered by the CI `go build + ./pie-manager version`
  smoke test): `runInstall`, `runStartWithCompose`, `forceRecreate`, `notify`,
  `podmanImageExists`, `focusExistingWindow`, `openBrowser`, `pgDataVolumeName`, `pgVersionMajor`,
  `pullImages`, `removeOldImageVersions`, `symlinkBinaryIntoLocalBin`, `performInstall` (thin
  sequencing glue — every decision it makes is covered by testing the pure functions it calls),
  `checkPostgresUpgradeCompatibility`'s real mismatch-detection path, and everything in
  `install_darwin.go`/`start_darwin.go`.

**Installer structure:**
- Shared by Linux and macOS (no build constraint), one concern per file:
  - `common.go`: CLI entry point (`main`, `printUsage`), `Version`, `defaultPort`;
  - `config.go`: the install directory's files (`.env` port, `VERSION`, `writeInstallConfig`);
  - `images.go`: image repos, compose command, pull, recreate, old-version cleanup;
  - `download.go`: GitHub release assets and `downloadFile`;
  - `binary.go`: `copyFile`, `selfUpdateBinary`, the `~/.local/bin` symlink;
  - `pg_guard.go`: the PostgreSQL major-version guard;
  - `flow.go`: `performInstall`/`performStart`, the sequences both platforms share.
- `install.go`, `start.go` — Linux only (`//go:build linux`), embedding the assets
- `install_darwin.go`, `start_darwin.go` — macOS (`//go:build darwin`)
- `launcher-native/` — separate Go module (issue #82): a native Windows launcher with no
  Podman, orchestrating a bundled Postgres + Python backend directly. Same fully-tested/
  untestable split as above; packaging assets (`AppxManifest.xml`,
  `gen-assets/`, `winres/`) live in this module.
  - Fully tested: `paths.go`, `ports.go`, the arg-builder functions in `postgres.go`/`backend.go`
    (`buildInitdbArgs`, `buildPostgresArgs`, `buildPgCtlStopArgs`, `buildCreateDbArgs`,
    `databaseURL`, `buildUvicornArgs`, `healthURL`, `buildPgqueuerArgs`), `runCapturedCommand`,
    `stopChildProcess`, `waitForHealth`, `readPostmasterPid`, `hideWindow`, `startPostgres`,
    `waitForPostgresReady`, `writePidRecord`/`readPidRecord`, `processStartTime`,
    `checkPostgresUpgradeCompatibility`'s two no-op branches (fresh install, version unchanged),
    and all of `staging.go`.
  - Untestable (real process spawn / OS liveness check): `runInitdb`, `stopPostgres`,
    `createAppDatabase`, `startBackend`, `startWorker`, `isPidRunning`,
    `recoverFromPreviousSession`, `recoverOrphanedPostgres`, `recoverOrphanedPythonProcess`,
    `killPid`, `startupSequence` (top-level orchestrator — its decisions are covered by testing
    the pure functions it calls), and all of `main.go` (WebView2/window glue). Covered by the CI
    install+launch smoke test (`package-native-launcher-msix` job): installs the real MSIX,
    launches it via `shell:AppsFolder`, polls `/api/admin/version`.
  - Non-obvious facts worth keeping (see `git log --grep '#<issue>'` for fix history):
    - Data lives under `%USERPROFILE%\PieManager\`, never `AppData`/`LocalAppData` — MSIX
      transparently redirects any write under `AppData` to a location wiped on uninstall.
    - `hideWindow` sets `CreationFlags: CREATE_NO_WINDOW` (raw `0x08000000`, not exported by Go's
      `syscall` on Windows) rather than `SysProcAttr.HideWindow`, which only hides a console
      *after* Windows allocates one. Matters specifically for Postgres: its Windows `EXEC_BACKEND`
      architecture (no `fork()`) has the postmaster relaunch itself via internal `CreateProcess`
      calls per background worker, each of which would otherwise get its own visible console.
    - `startPostgres` launches `postgres.exe` directly rather than via `pg_ctl start`, because
      `pg_ctl` spawns `postgres.exe` through its own `CreateProcess` call with a console window
      that `hideWindow()` on the `pg_ctl.exe` process has no influence over. A real Windows
      service (`CreateService`/`pg_ctl register`) was considered and rejected — both hard-require
      admin elevation, conflicting with this launcher's no-elevation design.
    - `waitForPostgresReady` polls the bundled `pg_isready.exe`, not a raw TCP dial — a bare
      `net.Dial` succeeds as soon as the listener socket is bound, measurably before the server
      can complete a real connection handshake, which broke `runMigrations` with "connection was
      closed in the middle of operation."
    - `startWorker` needs `cmd.Dir = backendAppDir(home)`: pgqueuer's own factory-loading
      (`adapters/cli/factories.py`) resolves `module:function` via `sys.path.insert(0,
      os.getcwd())`, not an `--app-dir` flag — confirmed against the installed `pgqueuer==1.5.0`
      source, no such flag exists.
    - `startBackend`'s `cmd.Env` must prefix `PATH` with `pgBinDir(home)` — the
      backup/restore endpoints (`backup_service.py`) shell out to bare `pg_dump`/`pg_restore` by name, and the
      launcher's inherited `PATH` has no reason to include the bundled `pgsql\bin`.
    - `backup_service.py`'s `pg_dump`/`pg_restore` subprocess calls decode stderr with `errors="replace"`,
      never a bare `.decode()` — stderr encoding depends on the OS console codepage (a
      French-locale Windows install emits cp1252, not UTF-8), and an undecodable byte must never
      crash the handler before it can report the real underlying error. Both calls also catch
      `OSError` around the launch itself, a distinct failure mode from a bad exit code (e.g.
      Defender blocking an unsigned, never-run binary).
    - `staging.go` re-stages the bundled pgsql/Python payloads on a version mismatch, tracked via
      a `bundle-id.txt` manifest derived from each payload's actual build inputs — never this
      app's own release `Version`, which changes every release regardless of whether these large
      (~150-250MB), rarely-changing payloads did. Re-staging first clears any orphaned
      `postgres.exe`/`python.exe` from an unclean previous session (Windows locks a directory a
      running executable still holds open), tracked via a self-written `backend.pid`/`worker.pid`
      record re-verified by process start time before being killed — closing the PID-reuse
      false-positive gap `isPidRunning` otherwise has for a non-Postgres process.
    - PostgreSQL is pinned to 18.4 (bumped from 16.14) to match every other platform — a PG18
      backup couldn't be restored by this launcher's previously-bundled PG16 `pg_restore.exe`.
      `pg_version_guard.go`'s `checkPostgresUpgradeCompatibility` refuses to start against an
      incompatible on-disk data directory, mirroring the container installer's own guard, but
      with different remediation text: the Microsoft Store silently replaces the previous package
      on update, so there's no old binary left to reopen and back up with.
- `testing/` — reproducible scripts to recreate the win11 libvirt/QEMU test VM from scratch on
  a fresh Fedora host (not part of the shipped product; see its own `README.md`)
- `testing/msix-loopback-poc/` — throwaway diagnostic confirming a full-trust MSIX-packaged
  WebView2 control can reach `localhost` (the gating question for issue #63); not part of the
  shipped product, see its own `README.md`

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
| Database | PostgreSQL 18 |
| Deployment | **Podman** Compose (never Docker) |
| Containerfiles | `Containerfile` (never `Dockerfile`) |

**Keep `@patternfly/react-icons` on the same major as `@patternfly/react-core`/`react-table`
(currently v6) — do not bump it alone.** A version mismatch reintroduces a dual-glyph icon
rendering bug (an old design + a "RH-UI" redesign overlaid, unstyled) that v6 core's own CSS
resolves by default (`.pf-v6-icon-rh-ui { display: none }`) when all three packages match. No
test catches a purely visual regression like this, so this has to stay a manual discipline.
Full v5→v6 migration history: #59.

**`recharts` is on v3** (bumped from v2, issue #3) — the only chart type it's used for is the
Dashboard's Treemap (`pages/dashboard/AllocationCharts.tsx`), since PatternFly-charts/Victory has no Treemap
equivalent. v3's `Treemap` requires an index signature (`[key: string]: unknown`) on custom
data node types to pass extra fields (`pool`, `poolColor`, `pct`) through to the `content`
render prop — add it to any new `TreemapNode`-like interface, or those fields silently come
back `undefined`. Trade-off accepted: v3's internal rewrite onto `@reduxjs/toolkit` adds ~8%
to the production bundle size.

**`@patternfly/react-charts` is on v8** (bumped from v7 for the React 19 migration, issue #110/
#111) — v8 dropped the bare `'@patternfly/react-charts'` entry point entirely (it resolves to
an empty module) in favor of two explicit subpaths, `/victory` (the same Victory-based API as
v7, prop-for-prop identical for every component this app uses) and `/echarts` (a new,
unrelated rewrite this app does not use). Always import from `'@patternfly/react-charts/victory'`
— including in `vi.mock(...)` calls in tests, which must mock that exact subpath, not the bare
package name. Every `victory-*` package (`victory-chart`, `victory-zoom-container`, etc.) is
now an *optional peer* of react-charts instead of a hard dependency, so each one actually used
(directly or via a react-charts component) must be listed explicitly in `package.json` — v7
brought all of them in for free.

**`@patternfly/react-charts` v8, `@types/react`, and `@types/react-dom` also required
one real code fix** during that same React 19 bump: `useRef<T>(null)`'s type changed from
`RefObject<T>` to `RefObject<T | null>` (the old type was always inaccurate — a ref is genuinely
`null` before mount). Any prop typed `React.RefObject<HTMLDivElement>` that receives such a ref
(e.g. `IndexChart`'s `chartContainerRef`) must be typed `React.RefObject<HTMLDivElement | null>`
instead.

**`app/PortfolioLayout.tsx`'s `PortfolioLayout` drives the sidebar's narrow-viewport visibility itself
(`app/useNarrowViewport.ts` + a direct inline `style` override on `<PageSidebar>`) — never go back to
PatternFly's own `isManagedSidebar`/`onPageResize` mobile detection for this.** Below PatternFly
v6's `xl` breakpoint (1200px), `.pf-v6-c-page__sidebar` only becomes visible via PatternFly's own
CSS when its `Page`-level `isMobile` context flag is true — a flag computed once via a
`ResizeObserver` near mount, which races the native WebView2 launcher's asynchronous initial
window-bounds call and never self-corrects (the window isn't resized again after launch). This is
a real, unfixable-from-userland race in PatternFly's own detection in this host environment
(issue #118), not something `isManagedSidebar` can paper over.

The fix: track narrowness with a plain `window.innerWidth` check, polled every 500ms for the
component's entire lifetime (cheap — React bails out of re-rendering on an unchanged boolean), not
on any bounded startup window — the launcher's startup delay before its real window bounds settle
isn't bounded (slower under virtualization), and WebView2 isn't guaranteed to fire a real `resize`
DOM event for a programmatic `PutBounds` call the way it does for a user drag-resize, so a
`resize`-listener-only fallback can't be trusted either. Force the sidebar's `transform`/`opacity`
via a direct inline `style` (highest CSS specificity, wins regardless of PatternFly's own class
state). Above 1200px, no override is applied — PatternFly's own CSS already makes the sidebar
visible unconditionally there.

Also ruled out before finding the real cause — no commit trail for these, pure dead ends, worth
remembering so a future similar-looking display glitch doesn't re-litigate the environment first:
QXL/SPICE virtual GPU, RDP codec/gfx pipeline, host-compositor stale repaint. The actual signal was
a user's own resolution testing (fails below ~1200px, works above it) pointing at a real CSS
breakpoint.
## Mandatory conventions

- **Code in English** — all source code, variable names, function names, comments, commit messages, and PR descriptions MUST be in English. Exception: README.md and user-facing documentation files may be in French. The UI itself is translated via i18n (fr/en).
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

## UI language (French/English)

The masthead's FR/EN switcher (`components/LanguageSwitcher.tsx`, on every layout in `app/`)
changes the language; `i18n/language.ts` keeps the choice in localStorage (`pie-language`,
French by default) and tags `<html lang>`. `App` remounts its tree on a change, so memoised
labels and charts rebuild in the new language. Rules:
- No hardcoded UI string: every label, title, aria-label, placeholder and error fallback goes
  through `t()` (`Trans` for text with markup), with the key in both `fr.json` and `en.json`.
  `i18n/locales.test.ts` fails on a key missing from either file, an empty value, mismatched
  `{{placeholders}}`, or a literal `t('...')` key absent from the files.
- No `'fr-FR'` literal: format through `utils/format.ts` (`formatNumber`, `formatLocaleDate`,
  `formatLocaleTime`, `formatEUR`...), which reads the locale (`fr-FR`/`en-GB`) at call time.
  en-GB keeps day/month/year; date inputs (`FrDatePicker`) always use dd/mm/yyyy.
- Values the backend stores in French (`Actif`, `Or physique`, `Courtage`, `Achat`...) are never
  translated, only their display, via `utils/valueLabels.ts`.
- Backend errors carry `detail = {"code", "message", "params"}` (`app/core/errors.py`:
  `api_error` in routers, `ApiError` in services). `code` is `<area>.<snake_case>`, translated
  under `apiErrors.<code>` with `params` filling its `{{placeholders}}`; `message` is the English
  fallback. Show them through `utils/errors.ts`'s `extractApiErrorMessage`, never by reading
  `detail` directly. `tests/test_api_error_codes.py` fails on a code missing from either locale.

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
(`docker.io/library/postgres:18-alpine`) to avoid "short-name resolution enforced" errors in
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
  - API: `GET/POST/PUT/DELETE /api/brokers/`
  - Python model: `app.models.broker.Broker`

- **`portfolio_accounts`** — join table Broker × Portfolio = the "Account", key
  `(portfolio_id, broker_id)`. Its cash lives in `account_cash_balances`, see "Cash wallets per
  currency" below.

## Cash wallets per currency (issue #186) — critical business rule

`account_cash_balances(portfolio_id, broker_id, currency, balance)` is the single source of truth
for cash: one wallet per account and currency, `balance` in that currency, never converted. Never
sum LIQUIDITE.* transactions. All logic is in `app/services/cash_service.py`:
- An account holds wallets in its broker's main currency (`Broker.currency`, editable) plus
  `Broker.cash_currencies`. `check_wallets_change` refuses removing a wallet that still holds
  cash or that a transaction still records, and a wallet in a currency the broker holds a
  `XXXEUR=X` forex position in (the two can't share an account).
- `settlement_currency` picks the wallet a new row moves: none for a forex-position row (not a
  fee) or a share grant; the row's currency if the account holds it (native `total_amount`);
  otherwise the EUR wallet by `total_amount_eur` on a EUR broker; otherwise a 400.
- The row records it in `transactions.cash_currency`; edit and delete reverse that recorded
  wallet. An edit re-decides it only when currency/ticker/type/operation really changed.
- Totals (`cash_balance_eur` in the accounts summary, dashboard liquidity, rebalancing) value
  every wallet at today's `<CUR>EUR=X` rate. The price sync creates and fetches that rate for
  every currency in use (`get_active_tickers`); `price_service.to_eur` logs a missing rate once.
- `balance_currency` (non-EUR chain) only follows rows whose currency's money really moved
  (`transaction_balances.tracks_currency_balance`): a USD trade a EUR broker settled in EUR has none.
- LIQUIDITE.* rows are excluded from holdings and positions everywhere (`cash_ticker_clause`),
  and they are the external flows of performance and IRR (every currency, in EUR; see
  "Performance measures the whole portfolio" below).

**Transaction ledger logic lives in `app/services/transaction_service.py`, not the router**
(`git log --grep 'extract transaction ledger'`). It is the routers' single entry point; the steps
it runs live in `transaction_balances.py` (running-balance chains), `transaction_fees.py` (linked
fees) and `transaction_update_steps.py` (the steps of an edit). `create_transaction_core`/
`update_transaction_core`/`delete_transaction_core` hold everything each mutating endpoint does
up to (not including) commit/refresh/snapshot-trigger; the router's own endpoint functions are
thin wrappers: fetch-or-404, call the `*_core` function, commit/refresh,
`trigger_snapshot_recompute`. The list endpoint calls `list_transactions` (filters, ordering,
pagination). `TransactionCreate`/`TransactionUpdate` (including
`TransactionCreate`'s derived-field validator) live in `transaction_schemas.py`, imported by
`transaction_service` (routers import them from there), to avoid a router-imports-service /
service-imports-router cycle;
`TransactionOut` (the response schema) stays in the router, since it's a pure FastAPI output
contract with nothing the service needs.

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

**Linked fees are fee lines, each entered in its own currency (issue #173).** A transaction
carries `fees: list[FeeLine{ticker, amount}]` (`transaction_schemas.py`, logic in `transaction_fees.py`), replacing the old
`courtage_eur`/`ttf_eur` fields. Rules:
- A line's currency is its fee product's currency, which must be EUR or the transaction's own
  currency. Its EUR equivalent is `amount × tx.exchange_rate`, so a broker's USD fee is typed
  exactly as shown, never converted by hand.
- Only an `Actif` transaction that isn't an Attribution may carry fees (deposits and
  withdrawals included). `FRAIS.COURTAGE.EUR`/`FRAIS.TTF.EUR` are auto-created if missing,
  since no migration seeds them.
- On update, `fees=None` leaves linked fees alone. A list is synced diff-based: a fee matching
  a line (ticker, amount, date, and parent rate unchanged for a non-EUR fee) is never
  rewritten. Prod data holds fees recorded at slightly different rates or roundings, and
  re-saving must keep them byte-identical. The form therefore loads each fee by its own ticker
  and `unit_price` (the native amount, `quantity` is always -1).
- The edit form fetches the edited row's fees on their own (`useLinkedFees`,
  `GET /api/transactions/?linked_transaction_id=`), never from the page's list: that list is
  filtered by ticker/currency, and a form built from it would send `fees: []` and delete the
  fees it never saw. If they fail to load, the form omits `fees` (left untouched).
- `update_transaction_core` recomputes derived EUR amounts only when `exchange_rate`,
  `quantity` or `unit_price` actually changed, not merely because they were resent.
- A broker's `default_fee_tickers` (`PUT /api/brokers/{id}/default-fees`, set in the broker
  modal) pre-fills empty lines on a new trade. The commission estimate only ever fills the EUR
  courtage/TTF lines, the TTF at the `ttf_rate` system setting (Configuration générale,
  `resolveTtfRate`, 0.4% when unset). In edit mode, the withdrawal-fee and Revolut FX
  auto-fills never run.

Linked fees use dedicated `FRAIS.*` tickers, never the parent's ticker. This was a regression at some point (git history predates the public
squash, exact commit unknown) — 2024 production data already used dedicated tickers; a
window of transactions created after the regression reused the parent asset's ticker.
Migration `mm66nn77oo88` retargets the affected historical rows (verified: exactly 9 rows,
8 parent transactions — 7 single-fee = courtage only, 1 two-fee = courtage then TTF, in
that creation order). **If you ever touch that retargeting SQL again**, read
`.claude/rules/alembic-migrations.md` first — a naive 3-sequential-UPDATE version silently
dropped the 2-fee group's TTF leg there.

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

## Forex position adjustment (fees and income) — critical business rule

A forex position (e.g. `JPYEUR=X`) is moved by two kinds of row besides its own Actif rows:
- Fees denominated in that currency (e.g. `FRAIS.COURTAGE.JPY`, type=Frais, currency=JPY)
  are deducted from it. In fee rows `quantity` is the number of fee events, not currency
  units; `total_amount` holds the actual amount.
- Income booked on the forex ticker itself in that currency (interest credited in JPY:
  type=Revenu, ticker=`JPYEUR=X`, currency=JPY) is added to it (issue #179). A dividend on a
  share is never matched: only `instrument_type='Cash'` tickers are adjusted.

A fee linked to a non-Cash parent (e.g. a JPY commission on a share trade) is excluded: the
broker charges it on the trade, not by drawing on the forex position (issue #173).

`price_service.get_forex_position_adjustments()` computes both amounts;
`dashboard_service.get_holdings()` and `accounts_summary_service.build_accounts_summary()`
(per account) apply them. The
Dashboard computes each broker's position separately, clamps it at 0, then sums, so one
broker's leftover fees can't eat into another broker's holding. Both pass zero-sum and negative Cash positions to it too, since a
position whose Actif rows net to zero can still be held thanks to its income alone.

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
`macro_indicators_service`...). A router keeps parameter parsing, the 404 (a service lookup
returning `None`, then `api_error(404, ...)`), the transaction boundary (`commit`/`refresh`, and an
`except IntegrityError` → 400 where one exists) and the mapping to its response schema. A service
raises `ApiError` for a business-rule refusal, never `HTTPException`, and never imports a router.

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

## Transaction running-balance display — `balance_eur` vs `balance_currency` (do not confuse)

Each `Transaction` row carries two running-balance columns computed at create/update time:
- `balance_eur` — a naive cumulative sum, `prev_balance_eur + total_amount_eur`, scoped per
  `(portfolio_id, account_id)` **across all currencies mixed together**. This is *not* a
  reliable "EUR cash on hand" figure once an account trades both EUR assets and a foreign
  currency (JPYEUR=X): buying/selling the forex position also feeds into this same additive
  chain, so treating it as a checkbook balance is misleading.
- `balance_currency` — the same running sum but scoped per `(portfolio_id, account_id,
  currency)`, i.e. one chain per native currency (e.g. a pure JPY ledger for JPYEUR=X trades).

**Critical: the frontend does NOT always display `balance_eur`.** In
`pages/transactions/transactionsTable.utils.ts` (`balanceEurCell`), the "Contrevaleur solde EUR"
column uses this logic:
```
tx.currency !== 'EUR' && tx.balance_currency != null
  ? formatEUR(tx.balance_currency * tx.exchange_rate)   // non-EUR rows
  : formatEUR(tx.balance_eur)                            // EUR rows only
```
So for any non-EUR-currency transaction (JPYEUR=X, etc.), the displayed value is
`balance_currency × exchange_rate` — the raw `balance_eur` column is computed and stored but
**never shown on screen** for those rows. Do not use `balance_eur` to judge correctness on a
non-EUR row; recompute `balance_currency × exchange_rate` instead.

**Also critical: only one row per day is ever displayed.** `endOfDayCurrencyIds` in
`pages/transactions/transactionsTable.utils.ts` shows a balance only on the transaction with the **highest id** for a
given `(date, currency)` group (assumed to be the day's closing state) — every other
same-day-same-currency row shows "—" regardless of what its own `balance_eur`/
`balance_currency` columns actually contain. A raw-data "chain consistency" check
(`balance == prev + amount`) will flag many rows that are never rendered at all.

**The account cash balance had the same contamination risk as `balance_eur`, for the same root
cause:** it used to add `total_amount_eur` for *every* transaction type/currency uniformly
(JPYEUR=X buys/sells included), so on any broker mixing EUR activity with a forex position
(Revolut, IBKR) it diverged from the real EUR cash position. Forex-position rows (a `XXXEUR=X`
ticker, not a fee) now move no wallet (`cash_service._moves_no_cash`): a forex buy/sell tracks a
*currency conversion*, whose EUR side is the separate, manually-entered LIQUIDITE.EURO row. A fee
sharing that ticker still moves cash (a real cost).

**A stored balance is a stateful running total shaped by years of deleted/edited transactions; it
cannot be safely reconstructed from today's transaction snapshot** (confirmed:
`SUM(total_amount_eur) WHERE currency='EUR'` ≠ either broker's real, confirmed balance — see the
two contradictory examples below). A currently-wrong account must be corrected with a one-time,
targeted `UPDATE account_cash_balances SET balance = <verified value>` for that specific
`(portfolio_id, broker_id, currency)` row — never a formula, never a bulk rewrite. Revolut/
Portfolio 1 was corrected this way, to the user-confirmed real balance. The issue #186 migration
copied each old `portfolio_accounts.cash_balance_eur` into its account's EUR wallet unchanged.

**There is no single derived SQL formula that reliably reconstructs the true EUR cash balance
across brokers — do not assume one, and do not invent one under pressure to "fix" a reported
gap.** Two formulas were each individually confirmed correct for *different* brokers in the same
investigation, and each was *wrong* for the other:
- Revolut/Portfolio 1: `cash_balance_eur` was negative (wrong). `SUM(total_amount_eur) WHERE
  currency='EUR'` matched the user-confirmed real EUR wallet exactly (right, by luck of Revolut's
  fully-segregated EUR/JPY wallet architecture).
- IBKR/Portfolio 1: `cash_balance_eur` matched the user-confirmed real EUR balance exactly
  (right, this time). `SUM(total_amount_eur) WHERE currency='EUR'` was off by tens of euros
  (wrong here).

This means the two brokers settle currency activity differently in ways this app's data model
doesn't cleanly capture, and no single query safely tells you which broker behaves which way.
**When a "wrong balance" is reported: verify the specific number against the user's actual
brokerage app/bank statement before proposing *any* fix** — including a "corrected" ground-truth
formula. Degiro's historical bulk-correction (anchored on `cash_balance_eur`) was safe only
because Degiro is 100% EUR with no forex activity at all, eliminating the ambiguity entirely —
do not generalize that approach to any broker with foreign-currency transactions.

**Known bug, fixed in code but not retroactively corrected everywhere** (`git log --grep 'scope
balance_eur'`): several `balance_eur`/`balance_currency` lookups filtered only by `account_id`,
not `(account_id, portfolio_id)`, letting one portfolio's running balance leak into another's
"previous balance" lookup on a broker shared across portfolios. Degiro's historical data was
bulk-corrected (safe — 100% EUR, no forex ambiguity). Revolut/IBKR's *transaction-level*
`balance_eur`/`balance_currency` history was **left uncorrected** — a bulk fix there needs
computing across mixed EUR+JPY activity, which isn't a simple sum (see above); don't attempt one
without re-deriving the exact formula first. Separate from the account's EUR wallet, which
IBKR's has always been accurate and Revolut's is now individually corrected.

**Known bug, fixed (`git log --grep 'propagate fee delta'`): an auto-linked courtage/TTF `Frais`
row never shifted the running balance of transactions already recorded at a later date.**
`create_fee_transaction` computed the fee's own `balance_eur` but never called
`propagate_balance_eur_delta` — the fee's cash impact reached the account balance correctly, but
never the "Contrevaleur solde EUR" display of a transaction entered earlier and dated later (the
normal case when backfilling a past trade after more recent ones already exist). A second,
related gap in the same function: `propagate_balance_eur_delta` only updated `balance_eur`,
never `balance_currency` — for an EUR row the two must always be equal, so a propagated shift
silently made them diverge (visible as the two columns disagreeing on one row). Both fixed (now in
`transaction_fees.py`/`transaction_balances.py`). The affected real rows were corrected with a
one-time, verified `UPDATE` per row, cross-checked against the account's own cash balance — same
discipline as the corrections above, safe here because that account is 100% EUR with no forex
activity.

**An edit reconciles the wallets once, after both branches** (`transaction_update_steps.move_wallet_after_update`), so
editing date and amount together keeps the amount's cash impact (the `date_changed` branch once
dropped it silently).

**A running balance starts from zero only when its chain has no earlier row at all** (issue
#209, `transaction_balances._prev_balance`): a new account's first row, or a backfill dated before its first row.
When earlier rows exist but none carries a balance (legacy history), the row stays NULL ("—")
rather than restarting from zero. Attributions are never part of a chain, and the
`balance_currency` chain only counts rows whose money moved in that currency.

**Every new row goes through `transaction_balances.enter_running_balances`**, a trade and each of its fractional
executions alike: it sets the row's balances and shifts every later row's by its amount. The
extra executions once skipped the shift, so a backfilled multi-execution order moved later
balances by its first execution only.

**Edits and deletes keep both chains in line** (issue #213): `transaction_update_steps.sync_currency_chain` moves a
non-EUR row's amount through its currency chain on edit, the counterpart of the `balance_eur`
logic, and `transaction_balances.remove_row` takes a deleted row (and its fees and fractional executions) out of
both chains. An edit that changes nothing affecting a chain never rewrites a stored balance.
`propagate_balance_eur_delta` sets an EUR row's `balance_currency` to its `balance_eur`, so a
backdated row realigns legacy EUR rows whose two columns disagreed.

## Health check endpoint

- `GET /api/admin/health` — returns `{"status": "healthy"}` (200) or 503 if DB unreachable
- Used by HAProxy active health check (`option httpchk`, `http-check send meth GET uri /api/admin/health`)
- HAProxy probes every 2s (`inter 2s rise 2 fall 3`) independently of incoming requests
- HAProxy config: `parse-resolv-conf` reads DNS from `/etc/resolv.conf` (portable across Docker/Podman)
  + `resolve-prefer ipv4` prevents dual-stack IPv6 issue in rootless Podman
  + `init-addr libc,none` allows HAProxy to start before backend is up

## Frontend startup resilience

`usePortfolios()` is configured with `retry: 30, retryDelay: 2000` — shows spinner for up
to 60s while backend warms up after container restart. Without this, the portfolio selection
page shows "Erreur lors du chargement" if the backend is still starting when the user opens
the app.

## React pattern to avoid — setState with unmodified new array ref

**Witnessed bug (fixed before the public v1.0.0 squash, so no commit to cite):** infinite re-render loop causing a 16-minute test hang.

**Dangerous pattern:**
```tsx
// filter() ALWAYS returns a new array, even if nothing changes
const handleFresh = (name: string) => {
  setStaleNames(prev => prev.filter(n => n !== name));
};
```

**Correct pattern:**
```tsx
// Return prev unchanged if nothing to do + useCallback for stable reference
const handleFresh = useCallback((name: string) => {
  setStaleNames(prev => {
    const idx = prev.indexOf(name);
    return idx === -1 ? prev : prev.filter(n => n !== name);
  });
}, []);
```

**Rule:** any callback passed as a prop to a child component that uses it in a `useEffect` **must** be wrapped in `useCallback`. Otherwise each parent re-render creates a new callback → child's useEffect re-fires → setState → re-render → infinite loop.

## React Query cache invalidation — scope to every affected screen, not just the triggering page

**Witnessed bug:** assigning/removing a ticker from a pool (`pages/admin/PoolManager.tsx`)
only refetched that page's own pool-products list. Holdings/Dashboard/Rebalancing
(`useHoldings`/`useDashboard`) kept serving React Query's cached pre-assignment result (5-minute
global `staleTime`, `main.tsx`), showing the ticker as "Non assigné" and Offensive+Defensive
pool totals not summing to the expected share of the portfolio — even though the backend always
computed pool membership live and correctly.

**Rule:** any mutation that changes pool/holdings composition must invalidate `['holdings']` and
`['dashboard']` query keys, not just refetch its own page-local list. When a screen looks stale
despite a confirmed-correct backend response, suspect a missing `invalidateQueries` call before
suspecting the data.

**The API layer owns every key and every refresh; pages and hooks never list keys.** Layout of
`frontend/src/api/`:
- `queryKeys.ts` (`qk`) builds every query key. It turns portfolio ids into strings, since a URL
  gives a string and the API a number, and TanStack compares keys strictly.
- `invalidation.ts` holds the lists of screens a change refreshes: `invalidatePortfolioQueries`
  (any transaction change), `invalidatePoolDependents` (pools and pool tickers),
  `invalidateBrokerDependents` (creating a broker, or changing its currencies or CTO flag) and
  `REFRESH_KEYS`/`invalidateLiveData` (price sync). Add a key there, never at a call site.
- One file per domain (`brokers.ts`, `pools.ts`...), re-exported by `queries.ts`. Pages import
  from `queries.ts` and tests mock it. Only `api/` imports `apiClient`.
- Every write is a mutation hook that refreshes what it affects once it succeeds: TanStack's
  `useMutation`, or `useInvalidatingMutation` (`mutation.ts`), which returns a function with the
  API call's own signature so a page keeps its own loading and error state.

In tests, `tests/utils/queries-mock.ts`'s `withMutationHooks` turns each mocked mutation hook
into the mocked API function it wraps, so a page test asserts on `createProduct` and the like.
Which keys each mutation refreshes is tested in `api/mutations.test.ts`. An invalidated key must
match a real query key: `['accounts']` and `'positions'` once matched nothing and refreshed
nothing.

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
update path itself (see "Transaction running-balance display" above for the fix and the manual
one-time correction). If a *different* kind of staleness/correctness concern is raised in the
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

**Never point `DATABASE_URL` at `compose.yaml`'s `postgres` service.** `compose.yaml` (dev)
and the production installer's `compose-prod.yaml` (`~/.local/share/pie-manager/`) both
resolve to the same podman-compose volume, `pie-manager_postgres_data` (verified via `podman
volume ls`) — since both directories share the basename `pie-manager` and neither sets an
explicit project name. Testing against it risks mounting the **real personal-data database**,
and `conftest.py`'s `engine` fixture does `drop_all()`/`create_all()`/`drop_all()`
unconditionally, which would wipe it. Use CI (`ci.yml`'s `integration-tests` job, fully
isolated) or a manually-named, differently-ported throwaway `postgres:18-alpine` container.

**Match CI's Python version (3.14) when testing locally in a container — mismatches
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
  - `test_price_sync.py` — Yahoo Finance price sync (httpx mocks, no DB)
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
is torn down at job end, never exposed). Both come from `postgres:18-alpine`'s own `initdb`
bootstrap, not this repo's config — not something to fix.

Also expected: `ERROR: duplicate key value violates unique constraint
"uq_fiscal_carry_forward_portfolio_year"`. Postgres always logs a constraint violation at
`ERROR` level before SQLAlchemy raises `IntegrityError` to the caller — a test deliberately
exercises the fiscal carry-forward create endpoint's duplicate-entry path, which
`fiscal.py`'s `except IntegrityError` converts into a clean `400`. The database confirming a
business rule (one carry-forward entry per portfolio per tax year) is enforced, not a bug.
