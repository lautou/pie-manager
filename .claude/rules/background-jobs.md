---
paths:
  - "backend/app/models/job_run.py"
  - "backend/app/tasks/job_runs.py"
  - "backend/app/core/pgq.py"
  - "backend/app/tasks/pgq_app.py"
  - "backend/app/utils/datetime_utils.py"
  - "backend/app/tasks/snapshots.py"
  - "backend/app/tasks/prices.py"
  - "backend/app/tasks/refresh_common.py"
  - "backend/app/tasks/github_update.py"
  - "backend/app/services/github_update_service.py"
  - "backend/app/api/routers/admin.py"
  - "backend/app/main.py"
  - "frontend/src/hooks/useAutoRefresh.ts"
  - "compose.yaml"
  - "compose-prod.yaml"
  - "installer/assets/compose-prod.yaml"
  - "installer/flow.go"
---

## Background job processing — PgQueuer (issue #66, Celery/Redis fully removed)

This app is single-user; a distributed-worker model (separate broker + worker process class) was
more machinery than it needed. All 6 periodic/on-demand background tasks run on PgQueuer; Celery
and Redis are fully removed (`git log --grep '#66'` for the migration history).
`pgq-worker` is now the only worker process/container in this app.

**`job_runs` table** (`app/models/job_run.py`, `app/tasks/job_runs.py`) replaces Redis-based
sync-status keys *and* Celery's `AsyncResult` for every task: one row per **execution attempt**
(schedule/on-demand/startup-triggered), not per logical job — `pgq_job_id` is deliberately not
unique (see below). Two mapping functions produce two different JSON shapes for two different
consumers: `to_sync_status_dict()` (paired with `get_latest_run(db, task_name)`, on the route's own
session through `latest_sync_status`; `get_latest` opens its own engine, for tasks and tests) reproduces what the
old Redis-backed `/sync-status` endpoints already returned; `to_task_status_dict()` (paired with
`get_by_id(run_id)`) reproduces Celery `AsyncResult`'s `PENDING`/`PROGRESS`/`SUCCESS`/`FAILURE`
vocabulary for `recompute_snapshots_range`'s admin progress-bar polling
(`GET /api/admin/task/{task_id}`) — the frontend's `TaskStatus.state` TS type is a closed union
over exactly those 4 strings, so an unmapped state renders a blank result box. Neither cutover
needed frontend changes — both mapping functions were built to match an existing JSON contract,
not the other way around.

**`app/core/pgq.py`** holds the web process's own asyncpg pool + `Queries` instance (FastAPI
`Depends(get_pgq_queries)`, mirrors the existing `get_db` idiom) — routers enqueue on-demand
jobs through this, independent of whether `pgq-worker` is currently up. Confirmed live: an
on-demand POST still returns 200 and the job sits queued even with `pgq-worker` killed.

**`app/tasks/pgq_app.py`** is the worker process itself (`pgq run app.tasks.pgq_app:main`, new
`pgq-worker` compose service) — registers both a `@pgq.schedule` (cron) and a `@pgq.entrypoint`
(on-demand/startup) handler per migrated task, both delegating to the same unchanged
`_run_X_refresh()` core the old Celery task called.

**Critical: PgQueuer's scheduler computes cron next-run times in UTC only** — no timezone
parameter exists anywhere in the library (confirmed from source). The 6 cron constants in
`pgq_app.py` are UTC-shifted from Celery `beat_schedule`'s Paris-local hour numbers (e.g. daily
snapshots' intended 19:00 Paris becomes `0 17 * * 1-5` for CEST) — a ±1h drift across the DST
transition is accepted rather than building timezone-aware scheduling for a personal app.
**Changing a cron expression in code does not update or clean up the old schedule row**:
PgQueuer's bootstrap does `INSERT ... ON CONFLICT (entrypoint, expression) DO NOTHING`, so a
changed expression creates a second row that coexists with (but no longer fires alongside) the
old one — `clean_old=True` on `@pgq.schedule` would delete it, not used here since no schedule's
cron value currently changes at runtime. Confirmed live via a temporary fast cron during
resilience testing.

**`job_runs.pgq_job_id` has no unique constraint — not a design choice made upfront**
(`git log --grep pgq_job_id`): PgQueuer redelivers a job stuck `picked` (worker killed
mid-handler) to the *same* `job.id` once `pgq-worker` restarts, so several `job_runs` rows can
legitimately share one `pgq_job_id` — don't re-add uniqueness here. A row stuck `running`
forever with no `finished_at` is the accepted, documented shape of an interrupted attempt (no
automatic orphan detection — the same gap Celery had, not a new regression).

**Every `DateTime` column in this app stores naive UTC — always serialize it through
`app/utils/datetime_utils.py`'s `to_utc_iso()`, never bare `.isoformat()`** (issue #72): a bare
`.isoformat()` omits the UTC offset, and JavaScript's `Date` constructor then parses the
offset-less string as *local* time, not UTC — every sync-status badge across the app displayed a
time off by the browser's UTC offset. `to_utc_iso()` attaches an explicit `+00:00`; use it at
every point a naive-UTC datetime crosses the API boundary, including any new one added later.

**`pgq-worker` compose service**: same image as `backend`, `command: pgq run
app.tasks.pgq_app:main`, depends on `backend` — no Redis env vars, since Celery/Redis were
removed entirely in issue #66's final step. Present in `compose.yaml` and `compose-prod.yaml`;
also present in `installer/assets/compose-prod.yaml`, but that copy is generated at build time
from the root file, not committed (see `.gitignore`) — no separate edit needed there.

**PgQueuer's schema lives in Alembic, so a pgqueuer bump can need a revision.** The worker
refuses to start on a schema older than its own version expects, and the pytest suite never
notices (it builds tables with `create_all` and runs PgQueuer in memory); only `ci.yml`'s worker
smoke step does. On a bump, run the new version's `pgq upgrade --plan` against a throwaway
database at `alembic upgrade head` and commit its output as a revision, like `dd33ee44ff55`
(1.3.2 to 1.5.0) and `hh77ii88jj99` (1.5.0 to 2.3.1). Check the downgrade with the previous
version's `pgq upgrade --plan`, which must have nothing left to apply: the first draft of
`hh77ii88jj99` recreated `pgqueuer_ep_prio_id_idx` without its `WHERE status = 'queued'`.

**Neither `backend` nor `pgq-worker` uses `depends_on: postgres: condition: service_healthy`
in either compose file — deliberately removed, not an oversight** (`git log --grep
service_healthy`): that condition hangs `build-installer.yml`'s CI runner indefinitely on its
podman-compose 1.6.0 + podman 4.9.3 combination, regardless of which service uses it. Both
services now use a plain, unconditioned `depends_on`; startup-ordering safety relies on
`restart: unless-stopped` plus HAProxy's own active health-check (`/api/admin/health` every 2s,
see root `CLAUDE.md`'s "Health check endpoint" section) as the real gate before traffic is
routed. Filed upstream as **containers/podman-compose#1541** — check whether it's fixed on a
version this project would adopt before ever re-adding `condition: service_healthy` here.

**Never nest `asyncio.run()` inside a PgQueuer handler — it runs inside the worker's own
persistent event loop already.** The Celery-era `fill_missing_snapshots`/
`recompute_snapshots_range` task bodies called `asyncio.run(...)` per phase/iteration (correct
for a *synchronous* Celery task spinning up a fresh loop per DB interaction) — reusing that
shape unchanged inside a `@pgq.entrypoint` raises `RuntimeError: asyncio.run() cannot be called
from a running event loop`. Confirmed live in step 4's Pass 2 (real wall-clock schedule
firing) — no mocked unit test exercises a real running PgQueuer loop, so this class of bug only
surfaces there. Fixed by rewriting both cores as plain `async def` with a single
engine/session (`app/tasks/refresh_common.py`'s `task_session()`) for the whole run and `await`
throughout (`_run_fill_missing_snapshots`/`_run_recompute_snapshots` in `snapshots.py`),
matching `app/tasks/prices.py`'s `_run_price_refresh` — every task registered in `pgq_app.py`
must follow this shape, never the older Celery-task one. The sync tasks open one
`task_session()` per phase (load, then store) and build their status dict with
`refresh_common`'s `sync_result`/`empty_sync_result`/`crumb_failed_result`.

**`recompute_snapshots_range` has a different `job_runs` lifecycle from every other task,
because its client needs a pollable `task_id` back synchronously, before the job is even
picked up.** Every other task's `job_runs` row is created by its own PgQueuer handler once the
worker actually starts processing it (via `start_run` inside `_run_tracked`) — fine, since
nothing polls those rows by identity, only "give me the latest run for this task_name."
`recompute_snapshots_range` is different: `admin.py`'s `POST /recompute-snapshots` calls
`job_runs.start_run(...)` itself *before* enqueueing, embeds the resulting `run_id` in the
PgQueuer payload (JSON: `{"start", "end", "run_id"}`), and returns `{"task_id": str(run_id)}`
immediately — so `GET /api/admin/task/{task_id}` has something real to poll even while the job
is still queued (mapped to `PENDING` via `to_task_status_dict`'s `total_steps==0` branch). The
entrypoint handler in `pgq_app.py` never calls `start_run` for this task — it only reports
progress onto the given row and owns the terminal `finish_run` call directly, so it can't reuse
the shared `_run_tracked` helper. Confirmed live: killing `pgq-worker` mid-run leaves the row
`PENDING`/`running` (not an error), and after PgQueuer's own heartbeat-staleness window elapses
and redelivers the job to the same `job.id`, the handler correctly resumes against the *same*
`run_id` rather than creating a duplicate row.

Tracking: #66 (main migration, complete). Related: #67 (`concurrency_limit=1` against
overlapping runs of the same task, implemented: see `pgq_app.py`'s module docstring).

## Daily snapshot logic

- Auto-generated at **app startup** (via PgQueuer entrypoint `fill_missing_snapshots` — see
  "Background job processing" above)
- Triggered at **midnight** when the app is open (frontend detection, `useAutoRefresh`)
- Excludes **weekends** (filter `EXTRACT(DOW) NOT IN (0, 6)`)
- Based on prices from `asset_prices` (yfinance + manual)
- The **Admin** page allows forced regeneration over a custom date range. It covers every
  weekday holding a price plus every date that already has a snapshot (`recompute_days`): a
  transaction dated on a holiday or a weekend creates a snapshot on a date with no price, which
  a price-days-only recompute used to skip, leaving it stale
- A transaction change (`trigger_snapshot_recompute`: create, edit, delete, bulk import, demo
  portfolio) recomputes every snapshot from its date to today (`days_from`: the date itself plus
  `recompute_days` up to today), since it changes every later day's positions and cash. An edit
  passes the earlier of its old and new dates
- Each (portfolio, date) snapshot is committed or rolled back on its own (`_compute_snapshot`),
  in the daily job, the gap filling and the admin range recompute alike. A failed one never
  poisons the session for the next: the run ends `partial` (or `failed` when no day could be
  computed, with an error the admin page shows) and lists the failed days, never a silent
  success. The range recompute reports its progress on its own session
  (`job_runs.record_progress`), not through an engine per day

## Yahoo Finance price sync

- Every 15 min via PgQueuer's own cron scheduler (`pgq-worker`, `refresh_prices_live`), plus
  once at **backend startup** (`main.py` lifespan enqueues every entrypoint of `STARTUP_JOBS`,
  `fill_missing_snapshots` and `refresh_prices_live` first, with `payload=b"startup"`, each
  through `_enqueue_startup_job`'s own try/except so one failing doesn't block the others) —
  see "Background job processing" above for the full migration context
- Source: `query1.finance.yahoo.com/v8/finance/chart/{ticker}` — returns `regularMarketPrice`
- **Glitch guard**: if the new price deviates by more than ×10 from the previous day, it is rejected
  and the ticker is added to `failed_tickers`. Protects against Yahoo scale errors (e.g. JPYEUR=X
  returned as 0.5418 instead of 0.005418). Implemented in `app/tasks/prices.py`.
- `Manuel` and `Fee` categories excluded from refresh

### Frontend auto-refresh — dual mechanism

`useAutoRefresh` (`frontend/src/hooks/useAutoRefresh.ts`) invalidates `REFRESH_KEYS`
(dashboard/positions queries) through two independent triggers:
- A blind 15-minute `setInterval` — a fallback safety net.
- A precise watch of `useSyncStatus().data?.finished_at` through the shared
  `useSyncStatusInvalidation` hook (also used by the indicator pages): invalidates as soon as
  that timestamp changes (skips the very first observed value on mount, to avoid an
  unnecessary refresh right after the page loads).

This makes Dashboard/Rebalancing refresh right when a price sync actually completes, instead
of waiting for the next blind interval tick.

## GitHub release update check (issue #113)

- `app/tasks/github_update.py`'s `check_github_update` PgQueuer schedule (every 6h, no
  Paris/DST shift — release timing doesn't depend on wall-clock time of day) calls the public,
  unauthenticated `api.github.com/repos/lautou/pie-manager/releases/latest` and caches
  `latest_version`/`release_url`/`checked_at`/`error` in `system_settings` (key
  `github_update.cache`). A failed check never clobbers a previously successful result — only
  `error`/`checked_at` update, so a transient GitHub hiccup can't regress a working badge.
- `GET /api/admin/github-update-status` always compares the cached `latest_version` against
  the **live** current version (never cached) — so the reported status is correct immediately
  after an app upgrade, not stale until the next 6h tick. The version, the cache read/write
  (through `settings_service`) and that verdict live in `app/services/github_update_service.py`;
  the task module keeps only the GitHub call and the scheduled check, on `task_session()`.
- No token, no entrypoint (no on-demand trigger site), no `job_runs` row — this is a
  lightweight internal cache refresh, not a user-visible "sync," and the repo is public so an
  unauthenticated call is all that's ever needed at this check frequency.

