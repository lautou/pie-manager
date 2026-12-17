# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Shared skeleton of the background refresh tasks (prices, ETF holdings, macro indicators, equity premium,
performance universes, missing snapshots): a short-lived DB session per phase, and the
sync-status dict every `_run_*_refresh` core returns (later mapped onto a `job_runs` row by
pgq_app.py's `_run_tracked`).
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

CRUMB_FAILED_ERROR = "could not acquire Yahoo session crumb"


@asynccontextmanager
async def task_session() -> AsyncIterator[AsyncSession]:
    """One fresh engine + session, disposed on exit. A task opens one per phase (load, then
    store) so no connection stays open across its network fetch. The SQLAlchemy names are
    imported at call time, so tests can patch `sqlalchemy.ext.asyncio.create_async_engine`."""
    from app.core.config import settings
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker

    eng = create_async_engine(settings.database_url, echo=False, pool_size=2)
    Session = async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)
    try:
        async with Session() as db:
            yield db
    finally:
        await eng.dispose()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def refresh_status(n_succeeded: int, failed: list[str]) -> str:
    """success when nothing failed, partial when some items succeeded, failed otherwise."""
    if not failed:
        return "success"
    return "partial" if n_succeeded > 0 else "failed"


def sync_result(started_at: str, total: int, succeeded: list[str], failed: list[str]) -> dict:
    """The sync-status dict of a finished run; `finished_at` is taken now."""
    n_ok = len(succeeded)
    return {
        "started_at": started_at,
        "finished_at": utc_now_iso(),
        "status": refresh_status(n_ok, failed),
        "total_tickers": total,
        "succeeded": n_ok,
        "failed_tickers": failed,
    }


def empty_sync_result(started_at: str) -> dict:
    """A run with nothing to refresh: a success over zero items."""
    return sync_result(started_at, 0, [], [])


def crumb_failed_result(started_at: str, total: int) -> dict:
    """A quoteSummary run aborted because no Yahoo session crumb could be acquired."""
    return {
        "started_at": started_at,
        "finished_at": utc_now_iso(),
        "status": "failed",
        "total_tickers": total,
        "succeeded": 0,
        "failed_tickers": [],
        "error": CRUMB_FAILED_ERROR,
    }
