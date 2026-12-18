# SPDX-License-Identifier: AGPL-3.0-or-later
from datetime import date, timedelta

from sqlalchemy import select, func

from app.core.database import AsyncSessionLocal
from app.tasks import job_runs
from app.tasks.refresh_common import task_session
from app.services.snapshot_service import backfill_snapshot_cash, compute_daily_snapshot, compute_monthly_snapshot
from app.services.portfolio_service import get_all_portfolios

FILL_FLOOR = date(2024, 1, 1)  # where filling starts for a portfolio with no snapshot yet


async def _compute_daily_snapshots_all_users(target_date_str: str | None):
    snap_date = date.fromisoformat(target_date_str) if target_date_str else date.today()
    async with AsyncSessionLocal() as db:
        portfolios = await get_all_portfolios(db)
        for portfolio in portfolios:
            await compute_daily_snapshot(db, portfolio_id=portfolio.id, snap_date=snap_date)
        await db.commit()


async def _compute_monthly_snapshots_all_users(target_date_str: str | None):
    snap_date = date.fromisoformat(target_date_str) if target_date_str else date.today()
    async with AsyncSessionLocal() as db:
        portfolios = await get_all_portfolios(db)
        for portfolio in portfolios:
            await compute_monthly_snapshot(db, portfolio_id=portfolio.id, snap_date=snap_date)
        await db.commit()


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
    """(portfolio, trading days to fill) for every portfolio whose snapshots stop before
    yesterday, all gaps found before any is filled."""
    from app.models.snapshot import DailySnapshot

    gaps = []
    for portfolio in await get_all_portfolios(db):
        last_result = await db.execute(
            select(func.max(DailySnapshot.date))
            .where(DailySnapshot.portfolio_id == portfolio.id)
        )
        start = _gap_start(last_result.scalar_one_or_none())
        if start > yesterday:
            continue
        gaps.append((portfolio, await _weekday_price_dates(db, start, yesterday)))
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
    for portfolio, trading_days in gaps:
        for snap_date in trading_days:
            try:
                await compute_daily_snapshot(db, portfolio_id=portfolio.id, snap_date=snap_date)
                await db.commit()
                computed += 1
            except Exception:
                await db.rollback()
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


async def _run_recompute_snapshots(start_date: str, end_date: str, run_id: int) -> dict:
    """Recompute daily snapshots for all users between start_date and end_date (inclusive).

    `run_id` is created by the caller (app/api/routers/admin.py's POST /recompute-snapshots,
    before enqueueing) so the client has a pollable task_id immediately, even before PgQueuer
    picks the job up — this core only ever reports progress onto that already-existing row via
    job_runs.update_progress, and never calls start_run/finish_run itself. The PgQueuer
    entrypoint handler (app/tasks/pgq_app.py) owns the terminal finish_run call on success or
    failure, mirroring how _run_tracked splits the same concerns for the other 5 tasks."""
    async with task_session() as db:
        trading_days = await recompute_days(db, date.fromisoformat(start_date), date.fromisoformat(end_date))
        total = len(trading_days)

        portfolios_list = await get_all_portfolios(db)

        for i, snap_date in enumerate(trading_days):
            await job_runs.update_progress(run_id, i + 1, total, snap_date.isoformat())
            for portfolio in portfolios_list:
                try:
                    await compute_daily_snapshot(db, portfolio_id=portfolio.id, snap_date=snap_date)
                except Exception:
                    pass
            await db.commit()
    return {"total": total}
