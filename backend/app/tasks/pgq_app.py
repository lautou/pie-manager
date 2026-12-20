# SPDX-License-Identifier: AGPL-3.0-or-later
"""
PgQueuer worker process (`pgq run app.tasks.pgq_app:main`, the `pgq-worker` service): every
background task of the app is registered here.

Registered handlers:
- schedule and entrypoint: `refresh_prices_live`, `compute_daily_snapshots_all_users`,
  `refresh_etf_holdings`, `refresh_macro_indicators`, `refresh_country_performance`,
  `refresh_sector_performance`, `refresh_equity_premium`, `refresh_bond_performance`;
- schedule only: `compute_monthly_snapshots_all_users` (no on-demand caller) and
  `check_github_update` (an internal cache refresh: no `_run_tracked`, no `job_runs` row,
  its handler only logs a failure);
- entrypoint only: `fill_missing_snapshots` (backend startup, admin "fill missing") and
  `recompute_snapshots_range` (admin). The latter's `job_runs` row is created by its caller
  (`app/api/routers/admin.py`) so the client gets a pollable `task_id` at once: see its handler.

**Overlap prevention (issue #67): a schedule that has a matching entrypoint enqueues onto it
instead of running the core, and that entrypoint has `concurrency_limit=1`.** The scheduler's
own dispatch never goes through the queue table, so without this a manual click or a startup
trigger could run alongside a cron tick of the same task, or a slow tick alongside the next one.
Crash recovery is PgQueuer's own heartbeat-based redelivery: a stale "picked" job is re-picked
by the restarted worker without counting twice against `concurrency_limit`.

**`_decode_trigger`'s payload contract has one exception: `compute_daily_snapshots_all_users`'s
entrypoint carries an ISO-date-or-absent payload, not a trigger name (see its docstring).**

**Never call `asyncio.run()` in a handler or core**: they run inside the worker's persistent
event loop (`RuntimeError: asyncio.run() cannot be called from a running event loop`). Cores are
plain `async def` functions with `await` throughout, on `refresh_common.task_session()`.

**Cron expressions are UTC.** PgQueuer seeds `croniter` with `datetime.now(timezone.utc)` and
has no timezone parameter. Hour-specific crons are shifted for Paris summer time (UTC+2), e.g.
daily snapshots' 19:00 Paris is `0 17 * * 1-5`; in winter they fire an hour earlier, an
accepted drift. The Yahoo-hitting daily refreshes are staggered 15 minutes apart (05:00 to
06:00 UTC); `check_github_update` (every 6 hours) is hour-agnostic.

`main()` is the factory `pgq run` expects: an async context manager yielding a fully
registered `PgQueuer` instance.
"""

import json
import logging
from contextlib import asynccontextmanager
from typing import Awaitable, Callable

import asyncpg
from pgqueuer import Job, PgQueuer
from pgqueuer.domain.models import Schedule

from app.core.pgq import asyncpg_dsn as _asyncpg_dsn
from app.tasks import job_runs
from app.tasks.bond_performance import _run_bond_performance_refresh
from app.tasks.country_performance import _run_country_performance_refresh
from app.tasks.equity_premium import _run_equity_premium_refresh
from app.tasks.etf_holdings import _run_etf_holdings_refresh
from app.tasks.github_update import run_github_update_check
from app.tasks.macro_indicators import _run_macro_indicators_refresh
from app.tasks.prices import _run_price_refresh
from app.tasks.sector_performance import _run_sector_performance_refresh
from app.tasks.snapshots import (
    _compute_daily_snapshots_all_users,
    _compute_monthly_snapshots_all_users,
    _run_fill_missing_snapshots,
    _run_recompute_snapshots,
)

logger = logging.getLogger(__name__)

REFRESH_PRICES_LIVE_CRON = "*/15 * * * *"
COMPUTE_DAILY_SNAPSHOTS_CRON = "0 17 * * 1-5"
COMPUTE_MONTHLY_SNAPSHOTS_CRON = "0 6 1 * *"
REFRESH_ETF_HOLDINGS_CRON = "0 4 * * 0"
REFRESH_MACRO_INDICATORS_CRON = "0 5 * * *"
REFRESH_COUNTRY_PERFORMANCE_CRON = "15 5 * * *"
REFRESH_SECTOR_PERFORMANCE_CRON = "30 5 * * *"
REFRESH_EQUITY_PREMIUM_CRON = "45 5 * * *"
REFRESH_BOND_PERFORMANCE_CRON = "0 6 * * *"
CHECK_GITHUB_UPDATE_CRON = "0 */6 * * *"

_VALID_ENTRYPOINT_TRIGGERS = {"on_demand", "startup", "schedule"}


def _decode_trigger(payload: bytes | None) -> str:
    """Whitelist-validated: a payload could in principle come from PgQueuer's own CLI/
    dashboard manually enqueuing a job, not just this app's own callers — trust nothing beyond
    the two values this app itself ever sends, default safely to "on_demand"."""
    if payload is None:
        return "on_demand"
    decoded = payload.decode("utf-8", errors="replace")
    return decoded if decoded in _VALID_ENTRYPOINT_TRIGGERS else "on_demand"


async def _run_tracked(
    task_name: str, trigger: str, core: Callable[[], Awaitable[dict]], pgq_job_id: int | None = None,
) -> None:
    """Shared glue for the 4 real tasks: start a job_runs row, run the unchanged
    _run_X_refresh() core, finish the row with its {status, total_tickers, succeeded,
    failed_tickers, error} result. No asyncio.run() needed here — PgQueuer
    handlers are natively async, already running inside the worker's persistent event loop."""
    run_id = await job_runs.start_run(task_name, trigger, pgq_job_id=pgq_job_id)
    try:
        result = await core()
    except Exception as exc:
        await job_runs.finish_run(run_id, status="failed", error=str(exc)[:200])
        logger.exception("pgq task failed: %s", task_name)
        return
    await job_runs.finish_run(
        run_id,
        status=result["status"],
        total_steps=result.get("total_tickers", 0),
        succeeded_steps=result.get("succeeded", 0),
        failed_items=result.get("failed_tickers", []),
        error=result.get("error"),
    )


# Tasks whose schedule handler just enqueues onto their own matching concurrency_limit=1
# entrypoint (see the module docstring's "Overlap prevention" section) instead of calling
# _run_tracked directly.
_ENQUEUE_ONTO_ENTRYPOINT_SCHEDULES = (
    ("refresh_prices_live", REFRESH_PRICES_LIVE_CRON),
    ("compute_daily_snapshots_all_users", COMPUTE_DAILY_SNAPSHOTS_CRON),
    ("refresh_etf_holdings", REFRESH_ETF_HOLDINGS_CRON),
    ("refresh_macro_indicators", REFRESH_MACRO_INDICATORS_CRON),
    ("refresh_country_performance", REFRESH_COUNTRY_PERFORMANCE_CRON),
    ("refresh_sector_performance", REFRESH_SECTOR_PERFORMANCE_CRON),
    ("refresh_equity_premium", REFRESH_EQUITY_PREMIUM_CRON),
    ("refresh_bond_performance", REFRESH_BOND_PERFORMANCE_CRON),
)


def _register_enqueue_schedule(pgq: PgQueuer, name: str, cron: str) -> None:
    @pgq.schedule(name, cron)
    async def _schedule(schedule: Schedule) -> None:
        await pgq.queries.enqueue(name, payload=b"schedule")


def _register_schedules(pgq: PgQueuer) -> None:
    """The tasks in _ENQUEUE_ONTO_ENTRYPOINT_SCHEDULES enqueue onto their matching entrypoint
    instead of calling _run_tracked directly — see the module docstring's "Overlap prevention"
    section for why. compute_monthly_snapshots_all_users has no entrypoint to unify onto, so it
    keeps the old direct-dispatch shape."""
    for name, cron in _ENQUEUE_ONTO_ENTRYPOINT_SCHEDULES:
        _register_enqueue_schedule(pgq, name, cron)

    @pgq.schedule("compute_monthly_snapshots_all_users", COMPUTE_MONTHLY_SNAPSHOTS_CRON)
    async def _compute_monthly_snapshots_schedule(schedule: Schedule) -> None:
        async def _core() -> dict:
            await _compute_monthly_snapshots_all_users(None)
            return {"status": "success"}
        await _run_tracked("compute_monthly_snapshots_all_users", "schedule", _core)

    @pgq.schedule("check_github_update", CHECK_GITHUB_UPDATE_CRON)
    async def _check_github_update_schedule(schedule: Schedule) -> None:
        try:
            await run_github_update_check()
        except Exception:
            logger.exception("pgq task failed: check_github_update")


# (entrypoint name, core function's *module-global name*) pairs sharing the identical
# concurrency_limit=1 + _run_tracked shape. Stored as a name, not a direct function reference,
# and resolved via globals() inside the handler below — tests patch these cores by module
# attribute name (e.g. patch("app.tasks.pgq_app._run_etf_holdings_refresh")), which only takes
# effect on a lookup made *after* the patch is applied. A direct reference captured once at
# import time would keep pointing at the original, unpatched function forever.
_SIMPLE_TRACKED_ENTRYPOINTS = (
    ("refresh_prices_live", _run_price_refresh.__name__),
    ("refresh_etf_holdings", _run_etf_holdings_refresh.__name__),
    ("refresh_macro_indicators", _run_macro_indicators_refresh.__name__),
    ("refresh_country_performance", _run_country_performance_refresh.__name__),
    ("refresh_sector_performance", _run_sector_performance_refresh.__name__),
    ("refresh_equity_premium", _run_equity_premium_refresh.__name__),
    ("refresh_bond_performance", _run_bond_performance_refresh.__name__),
)


def _register_tracked_entrypoint(pgq: PgQueuer, name: str, core_name: str) -> None:
    @pgq.entrypoint(name, concurrency_limit=1)
    async def _entrypoint(job: Job) -> None:
        core: Callable[[], Awaitable[dict]] = globals()[core_name]
        await _run_tracked(name, _decode_trigger(job.payload), core, pgq_job_id=job.id)


def _failed_days_error(result: dict) -> str | None:
    """The error a recompute run shows when no day could be computed (the admin page displays
    a FAILURE's error); None otherwise."""
    if result["status"] != "failed":
        return None
    return f"no snapshot could be computed ({len(result['failed_tickers'])} day(s) failed)"


def _register_entrypoints(pgq: PgQueuer) -> None:
    for name, core in _SIMPLE_TRACKED_ENTRYPOINTS:
        _register_tracked_entrypoint(pgq, name, core)

    @pgq.entrypoint("compute_daily_snapshots_all_users", concurrency_limit=1)
    async def _compute_daily_snapshots_entrypoint(job: Job) -> None:
        """On-demand payload is a plain ISO date string (or absent → today) — matches
        trigger_snapshot_recompute's own encoding in app/services/transaction_service.py: every
        snapshot from that date to today is recomputed. The
        schedule handler (issue #67) now enqueues here too, using the b"schedule" sentinel
        (never a valid ISO date string) to signal "trigger=schedule, no date" without
        colliding with the on-demand shape."""
        if job.payload == b"schedule":
            trigger, target_date_str = "schedule", None
        else:
            trigger = "on_demand"
            target_date_str = job.payload.decode() if job.payload else None

        async def _core() -> dict:
            return await _compute_daily_snapshots_all_users(target_date_str)
        await _run_tracked(
            "compute_daily_snapshots_all_users", trigger, _core, pgq_job_id=job.id,
        )
    # No entrypoint for compute_monthly_snapshots_all_users — zero on-demand call sites.

    @pgq.entrypoint("fill_missing_snapshots")
    async def _fill_missing_snapshots_entrypoint(job: Job) -> None:
        await _run_tracked(
            "fill_missing_snapshots", _decode_trigger(job.payload), _run_fill_missing_snapshots,
            pgq_job_id=job.id,
        )

    @pgq.entrypoint("recompute_snapshots_range")
    async def _recompute_snapshots_range_entrypoint(job: Job) -> None:
        """Different shape from every other handler here: run_id's lifecycle is owned by the
        caller (app/api/routers/admin.py's POST /recompute-snapshots), not this handler — the
        client needs a pollable task_id back synchronously, before the job is even picked up,
        so start_run() already ran before this job was enqueued. This handler only ever reports
        progress onto that existing row (inside _run_recompute_snapshots itself) and owns the
        terminal finish_run call — it never calls start_run, unlike every other entrypoint's
        _run_tracked, so it can't reuse that helper."""
        payload = json.loads(job.payload)
        run_id = payload["run_id"]
        try:
            result = await _run_recompute_snapshots(payload["start"], payload["end"], run_id)
        except Exception as exc:
            await job_runs.finish_run(run_id, status="failed", error=str(exc)[:200])
            logger.exception("pgq task failed: recompute_snapshots_range")
            return
        await job_runs.finish_run(
            run_id, status=result["status"], total_steps=result["total_tickers"],
            succeeded_steps=result["succeeded"], failed_items=result["failed_tickers"],
            error=_failed_days_error(result),
        )
    # No schedule for recompute_snapshots_range — admin-triggered only, never in Celery's
    # beat_schedule either.


@asynccontextmanager
async def main():
    conn = await asyncpg.connect(dsn=_asyncpg_dsn())
    try:
        pgq = PgQueuer.from_asyncpg_connection(conn)
        _register_schedules(pgq)
        _register_entrypoints(pgq)
        yield pgq
    finally:
        await conn.close()
