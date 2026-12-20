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

## Background job processing: PgQueuer (issue #66)

Every background task runs on PgQueuer; `pgq-worker` (same image as `backend`, `command: pgq run
app.tasks.pgq_app:main`, in `compose.yaml` and `compose-prod.yaml`) is the only worker process.
Which tasks have a schedule, an entrypoint or both, and why schedules enqueue onto their
`concurrency_limit=1` entrypoint (issue #67), is in `app/tasks/pgq_app.py`'s module docstring.
`installer/assets/compose-prod.yaml` is generated from the root file at build time (gitignored).

**`job_runs` table** (`app/models/job_run.py`, `app/tasks/job_runs.py`): the status store for
every tracked task, one row per **execution attempt** (schedule, on-demand or startup), not per
logical job. Two mapping functions serve two consumers:
- `to_sync_status_dict()`, with `get_latest_run(db, task_name)` on the route's own session
  (`latest_sync_status`; `get_latest` opens its own engine, for tasks and tests): the
  `/sync-status` endpoints;
- `to_task_status_dict()`, with `get_by_id(run_id)`: `PENDING`/`PROGRESS`/`SUCCESS`/`FAILURE`
  for `recompute_snapshots_range`'s admin progress bar (`GET /api/admin/task/{task_id}`). The
  frontend's `TaskStatus.state` type is a closed union over those 4 strings, so an unmapped state
  renders a blank result box.

**`app/core/pgq.py`** holds the web process's own asyncpg pool and `Queries` instance
(`Depends(get_pgq_queries)`, like `get_db`): routers enqueue through it whether `pgq-worker` is
up or not; the job waits in the queue.

**Never nest `asyncio.run()` in a PgQueuer handler**: it already runs inside the worker's event
loop and raises `RuntimeError: asyncio.run() cannot be called from a running event loop`. No
mocked unit test runs a real PgQueuer loop, so only a live worker shows it. Cores are plain
`async def` with `await` throughout, on `app/tasks/refresh_common.py`'s `task_session()` (one
session for the whole run in `_run_fill_missing_snapshots`/`_run_recompute_snapshots`; the sync
tasks open one per phase, load then store, and build their status with `sync_result`/
`empty_sync_result`/`crumb_failed_result`).

**Cron expressions are UTC**: PgQueuer has no timezone parameter. Hour-specific crons are shifted
for Paris summer time (daily snapshots' 19:00 Paris is `0 17 * * 1-5`); the 1-hour winter drift
is accepted. **Changing a cron expression does not remove the old schedule row**: PgQueuer's
bootstrap does `INSERT ... ON CONFLICT (entrypoint, expression) DO NOTHING`, so the changed
expression gets a second row and the old one stays (`clean_old=True` on `@pgq.schedule` would
delete it; unused, since no cron changes at runtime).

**`job_runs.pgq_job_id` is deliberately not unique**: PgQueuer redelivers a job stuck `picked`
(worker killed mid-handler) under the *same* `job.id` once `pgq-worker` restarts, so several rows
can share one `pgq_job_id`. A row left `running` with no `finished_at` is how an interrupted
attempt looks; there is no orphan detection.

**`recompute_snapshots_range` creates its `job_runs` row before the job is picked up.** Every
other tracked task's row is created by its handler (`start_run` inside `_run_tracked`), which is
fine since nothing polls those rows by identity. `admin.py`'s `POST /recompute-snapshots` calls
`job_runs.start_run(...)` itself, puts the `run_id` in the payload (`{"start", "end",
"run_id"}`) and returns `{"task_id": str(run_id)}` at once, so the client can poll while the job
is queued (`PENDING` through `to_task_status_dict`'s `total_steps==0` branch). The handler only
reports progress onto that row and owns `finish_run`; a redelivered job resumes against the same
`run_id`, never a duplicate row.

**Every `DateTime` column stores naive UTC: serialize it through `app/utils/datetime_utils.py`'s
`to_utc_iso()`, never bare `.isoformat()`** (issue #72). Without an offset, JavaScript's `Date`
parses the string as local time, so every sync-status badge showed a time off by the browser's
UTC offset. Applies to every point a naive-UTC datetime crosses the API boundary.

**PgQueuer's schema lives in Alembic, so a pgqueuer bump can need a revision.** The worker
refuses to start on a schema older than its own version expects, and the pytest suite never
notices (it builds tables with `create_all` and runs PgQueuer in memory); only `ci.yml`'s worker
smoke step does. On a bump, run the new version's `pgq upgrade --plan` against a throwaway
database at `alembic upgrade head` and commit its output as a revision, like `dd33ee44ff55`
(1.3.2 to 1.5.0) and `hh77ii88jj99` (1.5.0 to 2.3.1). Check the downgrade with the previous
version's `pgq upgrade --plan`, which must have nothing left to apply: the first draft of
`hh77ii88jj99` recreated `pgqueuer_ep_prio_id_idx` without its `WHERE status = 'queued'`.

**Neither `backend` nor `pgq-worker` uses `depends_on: postgres: condition: service_healthy`,
deliberately**: that condition hangs `build-installer.yml`'s CI runner indefinitely on its
podman-compose 1.6.0 + podman 4.9.3 combination. Both use a plain `depends_on`; startup ordering
relies on `restart: unless-stopped` plus HAProxy's active health check on `/api/admin/health`.
Upstream: containers/podman-compose#1541; check it is fixed in a version this project would adopt
before re-adding the condition.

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
  through `_enqueue_startup_job`'s own try/except so one failing doesn't block the others)
- Source: `query1.finance.yahoo.com/v8/finance/chart/{ticker}` — returns `regularMarketPrice`
- **Glitch guard**: if the new price deviates by more than ×10 from the previous day, it is rejected
  and the ticker is added to `failed_tickers`. Protects against Yahoo scale errors (e.g. JPYEUR=X
  returned as 0.5418 instead of 0.005418). Implemented in `app/tasks/prices.py`.
- Tickers fetched: `price_service.get_active_tickers` excludes `category='Frais'` and
  `instrument_type='Or physique'` products, and `prices._tickers_to_fetch` skips cash
  (`LIQUIDITE.*`) tickers. `get_active_tickers` also creates and fetches a `<CUR>EUR=X` rate
  product for every non-EUR currency a product is priced in or a broker holds cash in (issue #186)

### Frontend auto-refresh — dual mechanism

`useAutoRefresh` (`frontend/src/hooks/useAutoRefresh.ts`) invalidates `REFRESH_KEYS`
(`frontend/src/api/invalidation.ts`: the live-data queries) through two independent triggers:
- A blind 15-minute `setInterval` — a fallback safety net.
- A precise watch of `useSyncStatus().data?.finished_at` through the shared
  `useSyncStatusInvalidation` hook (also used by the indicator pages): invalidates as soon as
  that timestamp changes (skips the very first observed value on mount, to avoid an
  unnecessary refresh right after the page loads).

This makes Dashboard/Rebalancing refresh right when a price sync actually completes, instead
of waiting for the next blind interval tick.

## GitHub release update check (issue #113)

- `app/tasks/github_update.py`'s `check_github_update` PgQueuer schedule (every 6h) calls the
  public, unauthenticated `api.github.com/repos/lautou/pie-manager/releases/latest` and caches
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

