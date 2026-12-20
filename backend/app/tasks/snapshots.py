# SPDX-License-Identifier: AGPL-3.0-or-later
from datetime import date, timedelta

from sqlalchemy import select, func

from app.tasks import job_runs
from app.tasks.refresh_common import refresh_status, task_session
from app.services.snapshot_service import backfill_snapshot_cash, compute_daily_snapshot, compute_monthly_snapshot
from app.services.portfolio_service import get_all_portfolios

FILL_FLOOR = date(2024, 1, 1)  # where filling starts for a portfolio with no snapshot yet


async def _compute_daily_snapshots_all_users(target_date_str: str | None) -> dict:
    """Without a date (the evening schedule): today's snapshot of every portfolio. With one (a
    transaction created, edited or deleted, an import, a demo portfolio: see
    transaction_service.trigger_snapshot_recompute): every snapshot from that date to today,
    since a transaction changes every later day's positions and cash, not just its own."""
    async with task_session() as db:
        if target_date_str is None:
            days = [date.today()]
        else:
            days = await days_from(db, date.fromisoformat(target_date_str))
        return await _compute_days(db, days)


async def _compute_monthly_snapshots_all_users(target_date_str: str | None):
    snap_date = date.fromisoformat(target_date_str) if target_date_str else date.today()
    async with task_session() as db:
        portfolios = await get_all_portfolios(db)
        for portfolio in portfolios:
            await compute_monthly_snapshot(db, portfolio_id=portfolio.id, snap_date=snap_date)
        await db.commit()


async def _compute_snapshot(db, portfolio_id: int, snap_date: date) -> bool:
    """Computes and commits one (portfolio, date) snapshot on its own; a failure is rolled
    back, so the session stays usable for the next one. Whether it succeeded."""
    try:
        await compute_daily_snapshot(db, portfolio_id=portfolio_id, snap_date=snap_date)
        await db.commit()
        return True
    except Exception:
        await db.rollback()
        return False


async def _portfolio_ids(db) -> list[int]:
    """Read once, as plain ids: a rollback expires the loaded portfolios, and reading an
    expired attribute would need a lazy load an async session can't do."""
    return [p.id for p in await get_all_portfolios(db)]


def _days_result(days: list[date], failed: list[str]) -> dict:
    """The status dict of a run over `days` (see refresh_common.sync_result), a day failing
    when any portfolio's snapshot on it failed."""
    succeeded = len(days) - len(failed)
    return {
        "status": refresh_status(succeeded, failed),
        "total_tickers": len(days),
        "succeeded": succeeded,
        "failed_tickers": failed,
    }


async def _compute_days(db, days: list[date], on_day=None) -> dict:
    """Every portfolio's snapshot on each day, each committed or rolled back on its own.
    `on_day(step, total, day)` is awaited before each day (progress reporting)."""
    portfolio_ids = await _portfolio_ids(db)
    failed = []
    for step, snap_date in enumerate(days, start=1):
        if on_day is not None:
            await on_day(step, len(days), snap_date)
        results = [await _compute_snapshot(db, pid, snap_date) for pid in portfolio_ids]
        if not all(results):
            failed.append(snap_date.isoformat())
    return _days_result(days, failed)


async def _run_fill_missing_snapshots() -> dict:
    """Fill all missing daily snapshots from the last known snapshot to yesterday, then the
    cash of any snapshot that has none (backfill_snapshot_cash). Triggered
    from PgQueuer at backend startup and at midnight (frontend detection, see useAutoRefresh).
    Skips weekends. A single engine/session for the whole run — this now executes inside the
    PgQueuer worker's own persistent event loop (issue #66 step 4), unlike the old Celery task
    body, which needed a fresh asyncio.run() (and fresh engine) per DB interaction to avoid
    event-loop-binding issues across sync-task-body boundaries. Each (portfolio, date) gap is
    still committed and error-isolated individually, matching the old task's behavior: one
    bad date must not roll back or block any other."""
    yesterday = date.today() - timedelta(days=1)
    async with task_session() as db:
        gaps = await _find_snapshot_gaps(db, yesterday)
        computed = await _fill_gaps(db, gaps)
        # Snapshots from before cash_eur existed get their cash once; a no-op afterwards.
        await backfill_snapshot_cash(db)
        await db.commit()
    return {"status": "success", "total_tickers": computed, "succeeded": computed, "failed_tickers": []}


def _gap_start(last_date: date | None) -> date:
    """First date to fill: the day after the last snapshot, or FILL_FLOOR when there is none."""
    return (last_date + timedelta(days=1)) if last_date else FILL_FLOOR


async def _find_snapshot_gaps(db, yesterday: date) -> list[tuple]:
    """(portfolio id, trading days to fill) for every portfolio whose snapshots stop before
    yesterday, all gaps found before any is filled."""
    from app.models.snapshot import DailySnapshot

    gaps = []
    for portfolio_id in await _portfolio_ids(db):
        last_result = await db.execute(
            select(func.max(DailySnapshot.date))
            .where(DailySnapshot.portfolio_id == portfolio_id)
        )
        start = _gap_start(last_result.scalar_one_or_none())
        if start > yesterday:
            continue
        gaps.append((portfolio_id, await _weekday_price_dates(db, start, yesterday)))
    return gaps


async def _weekday_price_dates(db, start: date, end: date) -> list[date]:
    """Distinct weekday dates holding at least one price, between start and end inclusive."""
    from app.models.price import AssetPrice

    prices_result = await db.execute(
        select(AssetPrice.date)
        .where(
            AssetPrice.date >= start,
            AssetPrice.date <= end,
            func.extract('dow', AssetPrice.date).notin_([0, 6]),
        )
        .distinct().order_by(AssetPrice.date)
    )
    return [r[0] for r in prices_result.all()]


async def _fill_gaps(db, gaps: list[tuple]) -> int:
    """Computes and commits each (portfolio, date) snapshot on its own, rolling back a failed
    one without stopping. Returns how many were computed."""
    computed = 0
    for portfolio_id, trading_days in gaps:
        for snap_date in trading_days:
            computed += await _compute_snapshot(db, portfolio_id, snap_date)
    return computed


async def recompute_days(db, start: date, end: date) -> list[date]:
    """The dates a snapshot recompute covers between start and end inclusive: every weekday
    holding a price, plus every date that already has a snapshot. A snapshot written on a day
    without prices (a bank holiday, or the date of a transaction entered later) must be
    recomputed too, or it keeps whatever state it was first computed from."""
    from app.models.snapshot import DailySnapshot

    snapshot_dates = await db.execute(
        select(DailySnapshot.date).where(DailySnapshot.date >= start, DailySnapshot.date <= end).distinct()
    )
    return sorted(set(await _weekday_price_dates(db, start, end)) | {r[0] for r in snapshot_dates.all()})


async def days_from(db, start: date) -> list[date]:
    """The dates a transaction dated `start` changes: `start` itself (its own snapshot, even on
    a day without prices, as before) and every recompute day from it to today."""
    return sorted(set(await recompute_days(db, start, date.today())) | {start})


async def _run_recompute_snapshots(start_date: str, end_date: str, run_id: int) -> dict:
    """Recompute daily snapshots for all portfolios between start_date and end_date (inclusive).

    `run_id` is created by the caller (app/api/routers/admin.py's POST /recompute-snapshots,
    before enqueueing) so the client has a pollable task_id immediately, even before PgQueuer
    picks the job up: this core only reports progress onto that already-existing row, on its
    own session (job_runs.record_progress), and never calls start_run/finish_run itself. The
    PgQueuer entrypoint handler (app/tasks/pgq_app.py) owns the terminal finish_run call,
    with the status this returns: a failed (portfolio, date) is rolled back and reported
    (partial, or failed when no day succeeded), never silently skipped."""
    async with task_session() as db:
        days = await recompute_days(db, date.fromisoformat(start_date), date.fromisoformat(end_date))

        async def report(step: int, total: int, snap_date: date) -> None:
            await job_runs.record_progress(db, run_id, step, total, snap_date.isoformat())

        return await _compute_days(db, days, on_day=report)
