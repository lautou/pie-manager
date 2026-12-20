# Changelog

All notable changes to PIE Manager are documented in this file.

## [1.12.1] - 2026-12-20

### Fixed

- Never show an empty reason when the ECB rate is unavailable (#360)
- Let the backend stop on SIGTERM and fix the launcher's Go cache (#361)

## [1.12.0] - 2026-12-20

### Added

- Edit a pool in a popup instead of an inline panel (#334)
- Edit a broker's trading settings in a popup (#335)
- Reach the app-wide pages from the home screen (#338)
- Edit a broker and its trading settings in one popup (#339)
- Explain the rebalancing bar colours in a legend (#340)
- Add Spanish as a UI language (#343)

### Changed

- Cache macro series reads and stop opening an engine per sync status (#341)
- Drop the Performance page's unused requests and speed up its TWRR response (#342)
- **frontend:** Format figures and dates in the UI locale and share display helpers (#350)
- Save the broker popup in one request and share the universe routers (#352)
- Share one masthead, language switcher included, across every layout (#353)

### Fixed

- Use the stored pool colour in the treemap and the TWRR chart (#331)
- Let the sidebar toggle work on wide windows (#332)
- Keep a position's TWRR right through full exits and FX moves (#333)
- Open a pool's edit popup from its edit button only (#336)
- Stop logging 404s for unset settings and add a favicon (#344)
- **installer:** Harden start, update and native launcher startup (#345)
- Recompute snapshots up to today after a transaction change and harden the ledger (#346)
- Frontend page review fixes for transactions, portfolios, rebalancing, performance and tax (#347)
- Refresh every screen a change affects and fix native values, pool targets and admin errors (#348)
- Harden backend services found in the code review (batch B) (#349)
- **i18n:** Translate import row errors, percentages and remaining hardcoded UI strings (#351)
- Address the confirmed findings of an external code review (#359)

## [1.11.0] - 2026-12-19

### Added

- Show startup progress on the loading screens (#330)

### Changed

- Align injection seule with the global tolerance trigger (#329)

## [1.10.1] - 2026-12-19

### Fixed

- Seed real data in upgrade tests, give the demo a broker on fresh installs (#327)

## [1.10.0] - 2026-12-19

### Added

- **installer:** Migrate the database to PostgreSQL 19 on upgrade (#319)
- **launcher:** Migrate the Windows database to PostgreSQL 19 (#324)

### Fixed

- Bundle PostgreSQL 18.7 on Windows and order same-date prices by ticker (#318)
- **installer:** Keep the app's port on upgrade (#322)
- **backup:** Restore in one transaction so the worker can't break it (#323)

### Deps

- Upgrade pgqueuer to 2.3.1 and drop the typer pin (#313)

## [1.9.2] - 2026-12-18

### Fixed

- **snapshots:** Recompute every date that has a snapshot, not only price days (#294)

## [1.9.1] - 2026-12-18

### Added

- **pools:** Manage a pool's products from its edit button (#286) (#289)

### Changed

- **rebalancing:** One shortfall helper with an optional tolerance (#293)

### Fixed

- **rebalancing:** Injection and hybrid modes place the whole apport (#285) (#287)
- **ui:** Hybrid banner honours the tolerance; no infinite MAX % (#290)
- **rebalancing:** The tolerance is a global trigger; sells finance buys (#291)
- **rebalancing:** Show the card of a Legacy pool that gets sold (#292)

## [1.9.0] - 2026-12-17

### Added

- **brokers:** Set the CTO flag from the broker modal (#175)
- **tax:** Show the price behind each loss estimate and sale (#177)
- Enter linked fees in their own currency (#173) (#185)
- **backend:** Hold cash per currency on each account (#186) (#206)
- **frontend:** Manage and show cash per currency (#186) (#207)
- Propose the ECB reference rate on request in the transaction form (#186) (#208)
- **frontend:** FR/EN language switcher, translate every UI string (#228)
- Coded backend errors, translated in the frontend (#236)

### Changed

- **backend:** Public price/FX service, single pool-valuation pipeline (#221) (#222)
- **frontend:** Query layer split, one key factory, mutations own their refresh (#224) (#225)
- **backend:** Move accounts summary and holdings logic out of the routers (#230)
- **backend:** Move the remaining router logic into services (#235)
- **frontend:** Split TaxPage into tax/ components and utils (#237)
- **frontend:** Split GlobalConfigPage into one component per section (#238)
- **frontend:** Split DashboardPage into per-block components (#239)
- **frontend:** Split TransactionsPage into transactions/ components (#240)
- **tests:** Shared backend test factories (#241)
- **tests:** Shared frontend test data builders (#243)
- **frontend:** Single table sort hook (#246)
- **backend:** One generic performance-universe refresh and computation (#247)
- **frontend:** Pure transaction form rules (#248)
- **backend:** Split the longest service functions into named steps (#256)
- **frontend:** One shared chart-zoom hook (#257)
- **frontend:** Split types by domain, drop remaining any, translate hardcoded strings (#262)
- **frontend:** Type and extract the rebalancing simulator (#263)
- **frontend:** Honest effect triggers in useTransactionForm (#264)
- **backend:** No router touches the database, logic in services (#266)
- **backend:** Split oversized services, tasks and long functions (#268)
- **frontend:** Split oversized pages, index chart and App shell (#269)
- **backend:** Macro refresh on refresh_common, drop unused TWRR params (#275)
- **installer:** Split common.go by concern (#280)

### Fixed

- **dev:** Apply migrations when the dev stack starts (#176)
- **installer:** Pin HAProxy to the 3.4 branch and pre-pull the exact compose images (#181)
- **backend:** Add income booked on a forex ticker to the forex position (#179) (#183)
- **frontend:** Cancel SystemAdminPage timers on unmount (#180) (#184)
- **backend:** Rename fee product FRAIS.COMPTE to FRAIS.COMPTE.EUR (#187)
- **backend:** Pin typer below 0.29 so the PgQueuer worker starts (#191)
- **ci:** Make the Dependabot Postgres major-version ignore rule match (#194)
- **frontend:** Wait for a region before requesting macro indicators (#210) (#211)
- **backend:** Start the running balance at zero on a brand-new account (#209) (#212)
- **backend:** Keep running balances in line on edit and delete (#213) (#214)
- **frontend:** Keep linked fees on a filtered edit, and other pre-release fixes (#215) (#216)
- **backend:** Shift later balances by every fractional execution, ignore sold-out gold (#217) (#218)
- Publish the app and dev ports on the loopback interface only (#219) (#220)
- **installer:** Bump golang.org/x/sys to v0.51.0 (GO-2026-5024) (#226)
- Dev test findings after the language switcher (#231)
- **backend:** Measure IRR and TWRR on the whole portfolio, cash included (#233) (#234)
- **frontend:** Locale-aware zero share, show failed TTF saves (#242)
- **frontend:** Sort text columns in French collation order everywhere (#254)
- Chart zoom edge cases and a dead TWRR condition (#258)
- **frontend:** Keep a typed fee while this month's transactions load (#265)
- **backend:** Duplicate product ticker, stale upsert result, dead snapshot code (#267)
- No-currency position shown as EUR everywhere, half cents hidden by float noise (#274)
- **performance:** One external-flow rule for monthly, TWRR and IRR (#205) (#277)

## [1.8.5] - 2026-10-13

### Fixed

- **admin:** Stage psql in the backend image

## [1.8.4] - 2026-10-13

### Fixed

- **transactions:** Propagate fee delta to subsequent transactions

## [1.8.3] - 2026-10-09

### Fixed

- **rebalancing:** Make tolerance_ok_pct gate the computed trade amount, not just the label

## [1.8.2] - 2026-10-09

### Changed

- **rebalancing:** Extract macro context into its own nav section

### Fixed

- **admin:** Invalidate holdings/dashboard cache after pool ticker assignment
- **dashboard:** Exclude uninvested cash from allocation percentages
- **transactions:** Allow typing 0 into numeric transaction fields
- **forms:** Allow typing 0 into TaxPage and RebalancingPage numeric fields
- **date-picker:** Stop infinite focus loop + stabilize calendar popover height

## [1.8.1] - 2026-09-07

### Changed

- **indicators:** Move quadrant allocation comparison to Rebalancing page

### Fixed

- **admin:** Reset public schema before restoring a backup

## [1.8.0] - 2026-09-06

### Added

- **indicators:** Add 7 more regions to the growth/inflation quadrant
- **indicators:** Add growth/inflation quadrant classifier

### Fixed

- **installer:** Bump Windows native launcher's PostgreSQL 16.14 to 18.4

## [1.7.1] - 2026-09-06

### Fixed

- **admin:** Stop backup/restore crashing on non-UTF-8 subprocess output

## [1.7.0] - 2026-09-06

### Added

- **fiscal:** Tax-loss harvesting recommendation with fee-aware precision
- **portfolios:** Add demo portfolio generator
- **indicators:** Add sovereign bond market performance indicator

### Changed

- **frontend:** Migrate PortfolioSelectPage modals onto ConfirmModal
- **frontend:** Deduplicate error display across ConfirmModal callers

### Fixed

- **fiscal:** Include acquisition/disposal fees and exact proceeds in realized PV

## [1.6.0] - 2026-09-05

### Added

- **fiscal:** Per-year capital-gains detail and loss-harvesting candidates

### Fixed

- **compose:** Pin explicit project names to prevent dev/prod volume collision

### Rename

- **frontend:** "PV nette" -> "PV globale" in capital gains summary

## [1.5.7] - 2026-08-27

### Added

- **indicators:** Add asset-class performance and equity risk premium tabs (#123)

### Changed

- Collapse code-keyed CRUD duplication (backend + frontend) (#124)
- Dedup frontend CRUD hooks, FX-rate lookup, and dead code (#125)
- Dedup transactions.py balance logic + extract TransactionModal hook (#126)
- Dedup PV color/price badges/formatters, fix PV color bug, merge installer main.go
- Dedup get_or_404/crud_or_http (backend) and QueryStateGuard/chartZoom reconnect (frontend)
- Dedup held-quantity sign logic and auto-linked fee-transaction creation
- Split GlobalConfigPage's 408-line CommissionManager into two hooks
- Dedup installer runInstall/runStartWithCompose across Linux and macOS
- Dedup ticker-to-pool lookup in holdings.py
- Dedup native-currency int formatting via existing formatNativeCurrency
- Dedup FX spot-rate query in twrr_service via dashboard_service._get_spot_rates
- Use get_or_404 in transactions.py update/delete
- Dedup DailySnapshot per-date dedup via snapshot_service.dedupe_snapshots_by_date
- Dedup pgq_app.py schedule/entrypoint registration boilerplate
- Dedup latest-price-row lookup via dashboard_service._get_latest_price_rows
- Dedup PatternFly column-sort boilerplate via useColumnSort
- Replace native alert() with PatternFly <Alert> across admin/config pages
- Extract Quay.io image repo constants in installer/common.go
- **installer:** Drop installDesktopAndIcon's unused hasWebKit parameter
- **frontend:** Extract shared extractApiErrorMessage helper
- **installer:** Split performInstall into named, mostly-testable helpers
- **backend:** Extract transaction ledger logic into transaction_service

### Fixed

- Remove unused HTTPException import in brokers.py/products.py
- Dedup forex-fee adjustment, closing a latent bug in dashboard_service
- Compute TaxPage's CURRENT_YEAR from the real date instead of a hardcoded 2026
- Dedup position-value/held-quantity logic, closing a forex-fee gap in holdings history
- **frontend:** Handle failed PUT on the "include fees in CUMP" checkbox
- **backend:** Use r2() financial rounding for transaction balances

## [1.5.6] - 2026-08-24

### Fixed

- **deps:** Bump @babel/core to 7.29.7 to fix GHSA-4x5r-pxfx-6jf8
- **installer:** Always re-stage backend app source and Alembic migrations on launch
- **installer:** Version-aware re-staging for pgsql/Python interpreter, orphan recovery for backend/worker
- **installer:** Stop orphaned postgres via pg_ctl, not a raw kill on the postmaster pid
- **frontend:** Drop typescript's native compiler binary from the runtime image

## [1.5.5] - 2026-08-22

### Fixed

- **ci:** Pass --uploadTimeout to msstore publish to fix Azure blob upload failure

### Diag

- Temporarily allow msstore publish on workflow_dispatch for debugging

## [1.5.4] - 2026-08-22

### Added

- **installer:** Publish the self-signed cert alongside each MSIX release

## [1.5.3] - 2026-08-22

### Fixed

- **frontend:** Push main content aside instead of letting the sidebar overlay it
- **installer:** Always re-stage frontend_dist on every launch, not just first install

## [1.5.2] - 2026-08-21

### Added

- **admin:** Add a "Configuration générale" button when no accounts are assigned

### Fixed

- **frontend:** Use PatternFly isManagedSidebar for the sidebar toggle
- **frontend:** Drive sidebar narrow-viewport visibility ourselves, not via PatternFly
- **frontend:** Poll window.innerWidth for several seconds after mount, not once
- **frontend:** Poll window.innerWidth for the component's entire lifetime
- **ci:** Give manual workflow_dispatch MSIX test builds a distinct version
- **installer:** Remove invalid -- inside an XML comment in AppxManifest.xml
- **backend:** Set Cache-Control on served frontend so WebView2 stops caching stale builds

## [1.5.1] - 2026-08-20

### Fixed

- **launcher-native:** Pass APP_VERSION to the backend, fixes "vUNKNOWN" badge

## [1.5.0] - 2026-08-20

### Added

- **launcher-native:** Spawn PgQueuer worker, fix pg_dump/pg_restore PATH
- **installer:** Retire the WSL2/Podman Windows install path (#84)

### Fixed

- **launcher-native:** Suppress visible console windows for Postgres/uvicorn
- **frontend:** Clarify SyncBadge tooltip when sync looks stale but isn't broken
- **launcher-native:** Use pg_isready for Postgres readiness, not a raw TCP dial

## [1.4.8] - 2026-08-18

### Fixed

- **launcher-native:** Surface a failed command's real log content on-screen (#82)

## [1.4.7] - 2026-08-18

### Added

- **db:** Migrate to PostgreSQL 18 with a safe upgrade path (#58)

### Fixed

- **backend:** Implement missing /api/admin/github-update-status endpoint (#113)

## [1.4.6] - 2026-08-18

### Added

- **testing:** Add script to fetch the Windows 11 ISO directly from Microsoft
- **testing:** Fully automate win11 test VM install via autounattend.xml (issue #61)

### Changed

- **frontend:** Migrate Modal to the v6 ModalHeader/ModalBody/ModalFooter composition (#99)

### Fixed

- **background-jobs:** Prevent overlapping schedule/manual sync task runs (issue #67)
- **frontend:** Flatten codemod's triple-nested Masthead + strip review markers (#100)
- **frontend:** Migrate hardcoded var(--pf-v5-global--*) tokens to v6 (#101)
- **frontend:** Fix 2 real visual regressions found during #104 QA pass
- **frontend:** Clear RebalancingPage's debounce timer on unmount (#109)
- **frontend:** Restore dark sidebar theme lost in v5→v6 migration
- **frontend:** Make masthead sidebar-toggle icon white for legibility
- **frontend:** Actually fix masthead sidebar-toggle icon color

## [1.4.5] - 2026-08-17

### Fixed

- **security:** Pull OS security patches at build time in both Containerfiles

## [1.4.3] - 2026-08-16

### Added

- **installer:** Add launcher-native orchestration core (issue #82)
- **backend,installer:** Serve the built frontend for the native port (issue #82)
- **installer:** Add permanent MSIX packaging pipeline for the native launcher (issue #82)

### Fixed

- **launcher-native:** Apply Alembic migrations on every launch
- **launcher-native:** Stage bundled pgsql/python before use (issue #82)
- **poc:** Render real brand icon for MSIX assets instead of blue placeholders
- **installer:** Sign bundled Postgres binaries, ship their license files (issue #82)
- **frontend:** Scope Or physique manual price screen to portfolio holdings (#75)
- **launcher-native:** Decouple migration timeout from Postgres process timeout (issue #82)

## [1.4.2] - 2026-08-14

### Fixed

- Serialize naive-UTC datetimes with an explicit UTC offset (#72)
- Use vi.stubEnv instead of raw process.env in useSyncStatus.test.ts

## [1.4.1] - 2026-08-14

### Fixed

- **compose:** Break pgq-worker's dependency on postgres:service_healthy
- Remove condition: service_healthy entirely from compose depends_on

## [1.4.0] - 2026-08-14

### Added

- **tasks:** Add job_runs foundation + PgQueuer viability POC (issue #66 step 1)
- **backend:** Cut over 4 sync tasks from Celery to PgQueuer (issue #66 step 3)
- **backend:** Cut over the 4 remaining snapshot tasks to PgQueuer (issue #66 step 4)

## [1.3.3] - 2026-08-09

### Fixed

- **frontend:** Bump react-router-dom to v7 and fix splat-route fallback redirect (#47)
- **security:** Multi-stage frontend build to drop npm's own vulnerable node_modules

## [1.3.2] - 2026-08-09

### Fixed

- **backend:** Suppress pip root-user warning in Containerfile
- **backend:** Bump fastapi/starlette/python-multipart for HIGH CVEs
- **ci:** Filter Trivy image scans to fixable CVEs only
- **security:** Enable Dependabot and pin container base images by digest
- **security:** Run backend/worker containers as non-root user
- **security:** Refactor backend Containerfile to multi-stage build

## [1.3.1] - 2026-08-08

### Fixed

- **changelog:** Restore missing blank line between header and first entry
- **ci:** Add blank line between release notes' Changelog heading and content
- **ci:** Wait for Quay.io images before running install-test jobs

## [1.3.0] - 2026-08-08

### Added

- **installer:** Add macOS (Apple Silicon) installer
- **indicators:** Add country market performance leaderboard with index-label legend
- **ci:** Auto-generate CHANGELOG.md via git-cliff on release

### Changed

- **indicators:** Extract shared Yahoo Finance fetch and Redis sync-status helpers

### Fixed

- **installer:** Scope main.syso to Windows builds only
- **ci:** Stop silently swallowing non-final && chain failures in ci.yml
- **installer:** Fix macOS Podman PATH and dispatch-test image version
- **installer:** Fix GitHub API rate-limiting and Linux compose fallback in CI
- **installer:** Fix Windows CI install hang via Scheduled Task elevation
- **installer:** Skip blocking popups in CI, bump download-artifact to v8
- **installer:** Persist CI=true machine-wide so the Scheduled Task sees it
- **indicators:** Add index_label to queries.test.ts CountryPerfConfig fixtures
- **frontend:** Bump Containerfile to node:24-alpine for OpenSSL CVE

## [1.2.11] - 2026-08-08

### Fixed

- **rebalancing:** Compute injection sufficiency server-side, add configurable severity thresholds

## [1.2.10] - 2026-07-17

### Fixed

- **launcher:** Show PIE Manager icon in the window title bar

## [1.2.9] - 2026-07-17

### Fixed

- **installer:** Quiet WSL install output and suppress OOBE welcome popup

## [1.2.8] - 2026-07-16

### Fixed

- **installer:** Verify WSL2 engine actually works, not just feature flags

## [1.2.7] - 2026-07-16

### Fixed

- **installer:** Make popups topmost and register a single resume mechanism

## [1.2.6] - 2026-07-16

### Fixed

- **installer:** Prevent concurrent instances when RunOnce and the resume Scheduled Task both fire

## [1.2.5] - 2026-07-16

### Added

- **installer:** Ask to launch PIE Manager on success, add missing desktop shortcut

## [1.2.4] - 2026-07-16

### Added

- **transactions:** Bulk Excel import with preview, dedup, and atomic commit
- **portfolio:** Add Importer shortcut button to portfolio selection cards

### Fixed

- **installer:** Tolerate already-newer AppX packages in Add-AppxPackage fallback
- **installer:** Fix RunOnce PathNotFound and podman machine ssh command mangling
- **installer:** Populate VersionInfo metadata and add Scheduled Task RunOnce fallback

## [1.2.3] - 2026-07-15

### Added

- **installer:** Authenticode-sign Windows executables with timestamp

## [1.2.2] - 2026-07-14

### Fixed

- **indicators:** Restore native-selection prevention, reset button, and tick format on macro charts; unify hover tooltip with Performance

## [1.2.1] - 2026-07-14

### Fixed

- **indicators:** Correct drag-to-zoom scale + add preset period buttons

## [1.2.0] - 2026-07-14

### Added

- **holdings:** ETF look-through composition + pool sector/company allocation
- **indicators:** Add macro indicators page with dynamic user-managed regions

### Fixed

- **lint:** Move TypeVar assignment after imports (Ruff E402)

## [1.1.0] - 2026-07-13

### Added

- **products:** Product/Transaction typology refactor (instrument_type, fee_type, operation)

## [1.0.25] - 2026-07-13

### Fixed

- **transactions:** Apply cash_balance_eur delta when date+amount change together
- **rebalancing:** Compute "après" % against total_current in full-rebalance mode

## [1.0.24] - 2026-07-13

### Fixed

- **transactions:** Exclude forex-position trades from cash_balance_eur

## [1.0.23] - 2026-07-13

### Added

- **sync:** Precise refresh on price sync completion + sync at startup

### Changed

- **frontend:** Replace window.confirm with PatternFly ConfirmModal

### Fixed

- **transactions:** Compute balance_eur for recreated linked fees on update
- **transactions:** Scope balance_eur lookups by portfolio_id
- **tests:** Fix stale-mock leak hiding SystemAdminPage coverage, close RefreshBanner gap
- **commission:** Handle sale-rate PUT errors, close row-level edit coverage

## [1.0.22] - 2026-07-05

### Added

- **transactions:** JPYEUR=X form UX + balance_currency for non-EUR positions

### Fixed

- **coverage:** Suppress unreachable False branch in holdings downsampling
- **coverage:** Replace redundant elif with else for sibling balance_currency

## [1.0.0 – 1.0.21] - 2026-05-31 to 2026-06-05

_Early development history. Individual version tags between v1.0.1 and
v1.0.20 were deleted during early iteration and no longer exist, so this
entry combines every change from the initial public release through
v1.0.21 rather than guessing at the lost boundaries. Every release from
v1.0.22 onward (above) has an accurate, individually generated entry._

### Added

- Launcher.ps1 — Edge --app mode, proper wait loop, clean shortcut
- Externalize app version via INSTALLER_VERSION env var
- Migrate container registry from ghcr.io to quay.io
- **windows:** Auto-start Podman Machine at Windows login
- **windows:** Add prerequisite installer for WSL2 + Podman setup
- Replace nginx with HAProxy, merge Windows installer, add /health endpoint
- **frontend:** Broker UX improvements + deposit form + refresh banner fix
- **windows:** Replace Edge --app launcher with native WebView2 Go binary
- **launcher:** Dynamic status messages + remove fixed timeout

### Fixed

- Install podman-compose via dnf+pip in Podman Machine at every install
- Use full path for podman-compose inside WSL machine
- Use 'podman machine ssh' instead of 'wsl -d' for compose commands
- Use 'cmd /c start' to open browser on Windows
- Use rundll32 url.dll to open browser on Windows
- Shortcut uses PowerShell to start app + open browser reliably
- On Windows, browser is opened by launcher.ps1 only
- Launcher.ps1 brings existing PIE Manager window to front
- Date format DD/MM/YYYY in manual price and transaction forms
- **ci:** Strip v prefix from VERSION in publish-images workflow
- Remove unused TextInput import in ManualPricePage
- **test:** Correct URL for daily-holding-values endpoint
- **windows:** Convert WSL compose path in pure Go, no SSH wslpath call
- **windows:** Use 'podman compose' (native) instead of pip podman-compose
- **windows:** Pause on exit + log install path + error on .env write
- **installer:** Survive pull failure on upgrade — keep existing container images
- **windows:** Start Podman Machine before compose on pie-manager start
- **installer:** Correct image registry from ghcr.io to quay.io
- **haproxy:** Bind on port 8080 instead of 80 — rootless Podman cannot bind privileged ports
- **haproxy:** Use http-check connect syntax for HAProxy 3.x active health checks
- **haproxy:** Use TCP check + purge unused images after upgrade
- **haproxy:** Resolve IPv4/IPv6 dual-stack issue with docker_dns resolver
- **haproxy:** Use parse-resolv-conf for portable DNS resolution
- **haproxy:** Use fully qualified image name for Fedora compatibility
- **installer:** Use fully qualified image names for all Docker Hub images
- **installer:** Targeted image cleanup + compose hardening
- **windows:** Enable podman-restart.service via symlink instead of systemctl
- **windows:** Retry podman machine start — WSL2 may not be ready at login
- **launcher:** Suppress console window for podman subprocess

### Changed

- **installer:** Move readAppPort to common.go for cross-platform reuse
