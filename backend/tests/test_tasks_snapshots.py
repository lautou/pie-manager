# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for app/tasks/snapshots.py.

_compute_daily_snapshots_all_users/_compute_monthly_snapshots_all_users are unchanged from
before issue #66 (still called directly, not via Celery's .delay() — PgQueuer wraps them now,
see app/tasks/pgq_app.py and test_pgq_app.py). _run_fill_missing_snapshots and
_run_recompute_snapshots are new (issue #66 step 4) async cores, replacing the old Celery
tasks' asyncio.run()-per-phase bodies with a single session/engine for the whole run — see
pgq_app.py's module docstring for why nesting asyncio.run() inside a PgQueuer handler crashes.
refresh_prices_task (dead code — no beat entry, no caller anywhere, fully superseded by
app/tasks/prices.py's refresh_prices_live) was deleted along with its tests here.
"""
from datetime import date, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.tasks import job_runs


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _make_portfolio(pid: int):
    """Minimal portfolio-like object with .id attribute."""
    p = MagicMock()
    p.id = pid
    return p


def _make_full_session(mock_db):
    """Wrap mock_db in a session factory that works as async context manager.

    Uses a plain class with async __aenter__/__aexit__ so no AsyncMock._execute_mock_call
    coroutine is left to be garbage-collected unawaited (a RuntimeWarning at teardown).
    """
    class _FakeSession:
        async def __aenter__(self):
            return mock_db

        async def __aexit__(self, *args):
            return False

    return MagicMock(return_value=_FakeSession())


def _make_engine_mock():
    """Make a mock async engine."""
    eng = MagicMock()
    eng.dispose = AsyncMock()
    return eng


# ---------------------------------------------------------------------------
# _compute_daily_snapshots_all_users / _compute_monthly_snapshots_all_users
# ---------------------------------------------------------------------------

_ALL_USERS_TASKS = pytest.mark.parametrize("task, compute", [
    ("_compute_daily_snapshots_all_users", "compute_daily_snapshot"),
    ("_compute_monthly_snapshots_all_users", "compute_monthly_snapshot"),
], ids=["daily", "monthly"])


async def _run_all_users_task(task: str, compute: str, portfolio_ids: list[int], target_date_str):
    """Runs the task against mocked portfolios; returns (compute mock, db mock)."""
    import app.tasks.snapshots as mod

    mock_db = AsyncMock()
    mock_db.commit = AsyncMock()
    portfolios = [_make_portfolio(pid) for pid in portfolio_ids]
    with patch.object(mod, "AsyncSessionLocal", _make_full_session(mock_db)), \
         patch.object(mod, "get_all_portfolios", new_callable=AsyncMock, return_value=portfolios), \
         patch.object(mod, compute, new_callable=AsyncMock) as mock_snap:
        await getattr(mod, task)(target_date_str)
    return mock_snap, mock_db


@pytest.mark.asyncio
@_ALL_USERS_TASKS
async def test_all_users_task_computes_every_portfolio_then_commits_once(task, compute):
    """One snapshot per portfolio from get_all_portfolios, on the given date, then one commit."""
    mock_snap, mock_db = await _run_all_users_task(task, compute, [1, 2], "2025-03-10")

    assert [c.kwargs for c in mock_snap.call_args_list] == [
        {"portfolio_id": 1, "snap_date": date(2025, 3, 10)},
        {"portfolio_id": 2, "snap_date": date(2025, 3, 10)},
    ]
    mock_db.commit.assert_awaited_once()


@pytest.mark.asyncio
@_ALL_USERS_TASKS
async def test_all_users_task_defaults_to_today(task, compute):
    """Without a target date, the snapshot is computed for date.today()."""
    mock_snap, _ = await _run_all_users_task(task, compute, [7], None)

    mock_snap.assert_awaited_once()
    assert mock_snap.call_args.kwargs == {"portfolio_id": 7, "snap_date": date.today()}


# ---------------------------------------------------------------------------
# _run_fill_missing_snapshots — single session for the whole run (issue #66 step 4)
# ---------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def _no_cash_backfill():
    """These tests drive _run_fill_missing_snapshots with a mocked session; the cash backfill
    it ends with runs real queries, tested on its own in test_snapshot_cash.py."""
    with patch("app.tasks.snapshots.backfill_snapshot_cash", new_callable=AsyncMock, return_value=0) as m:
        yield m


@pytest.mark.asyncio
async def test_run_fill_missing_snapshots_ends_with_the_cash_backfill(_no_cash_backfill):
    import app.tasks.snapshots as mod

    mock_db = AsyncMock()
    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=_make_engine_mock()), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=_make_full_session(mock_db)):
        await mod._run_fill_missing_snapshots()

    _no_cash_backfill.assert_awaited_once_with(mock_db)
    mock_db.commit.assert_awaited_once()

@pytest.mark.asyncio
async def test_run_fill_missing_snapshots_no_portfolios():
    import app.tasks.snapshots as mod

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    session_factory = _make_full_session(mock_db)

    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory):
        result = await mod._run_fill_missing_snapshots()

    assert result == {"status": "success", "total_tickers": 0, "succeeded": 0, "failed_tickers": []}


@pytest.mark.asyncio
async def test_run_fill_missing_snapshots_already_up_to_date():
    """If last_date is yesterday, start > yesterday → continue (no computation)."""
    import app.tasks.snapshots as mod

    yesterday = date.today() - timedelta(days=1)
    portfolio = _make_portfolio(99)

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()

    scalar_result = MagicMock()
    scalar_result.scalar_one_or_none.return_value = yesterday
    mock_db.execute = AsyncMock(return_value=scalar_result)

    session_factory = _make_full_session(mock_db)

    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[portfolio]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.compute_daily_snapshot", new_callable=AsyncMock) as mock_snap:
        result = await mod._run_fill_missing_snapshots()

    mock_snap.assert_not_called()
    assert result["succeeded"] == 0


@pytest.mark.asyncio
async def test_run_fill_missing_snapshots_computes_missing_days():
    """If last_date is 3 days ago and there are 2 trading days to fill,
    compute_daily_snapshot is called once per trading day."""
    import app.tasks.snapshots as mod

    yesterday = date.today() - timedelta(days=1)
    two_days_ago = yesterday - timedelta(days=1)
    trading_days = [two_days_ago, yesterday]
    portfolio = _make_portfolio(7)
    four_days_ago = yesterday - timedelta(days=3)

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    mock_db.commit = AsyncMock()

    scalar_result = MagicMock()
    scalar_result.scalar_one_or_none.return_value = four_days_ago
    all_result = MagicMock()
    all_result.all.return_value = [(d,) for d in trading_days]
    mock_db.execute = AsyncMock(side_effect=[scalar_result, all_result])

    session_factory = _make_full_session(mock_db)
    snap_mock = AsyncMock()

    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[portfolio]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.compute_daily_snapshot", snap_mock):
        result = await mod._run_fill_missing_snapshots()

    assert snap_mock.call_count == len(trading_days)
    assert result["succeeded"] == len(trading_days)


@pytest.mark.asyncio
async def test_run_fill_missing_snapshots_no_last_date_uses_default_start():
    """When no last DailySnapshot exists, start = date(2024, 1, 1).
    If no trading days are returned either, nothing is computed."""
    import app.tasks.snapshots as mod

    portfolio = _make_portfolio(42)
    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()

    scalar_result = MagicMock()
    scalar_result.scalar_one_or_none.return_value = None
    all_result = MagicMock()
    all_result.all.return_value = []
    mock_db.execute = AsyncMock(side_effect=[scalar_result, all_result])
    session_factory = _make_full_session(mock_db)

    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[portfolio]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.compute_daily_snapshot", new_callable=AsyncMock) as mock_snap:
        await mod._run_fill_missing_snapshots()

    mock_snap.assert_not_called()


@pytest.mark.asyncio
async def test_run_fill_missing_snapshots_exception_in_compute_does_not_crash():
    """If compute_daily_snapshot raises for one day, the loop continues without crash —
    the exception is caught and that day's session is rolled back, not the whole run."""
    import app.tasks.snapshots as mod

    yesterday = date.today() - timedelta(days=1)
    portfolio = _make_portfolio(55)
    four_days_ago = yesterday - timedelta(days=3)

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    mock_db.rollback = AsyncMock()

    scalar_result = MagicMock()
    scalar_result.scalar_one_or_none.return_value = four_days_ago
    all_result = MagicMock()
    all_result.all.return_value = [(yesterday,)]
    mock_db.execute = AsyncMock(side_effect=[scalar_result, all_result])
    session_factory = _make_full_session(mock_db)

    snap_mock = AsyncMock(side_effect=RuntimeError("DB exploded"))

    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[portfolio]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.compute_daily_snapshot", snap_mock):
        # Must not raise
        result = await mod._run_fill_missing_snapshots()

    mock_db.rollback.assert_called_once()
    assert result["succeeded"] == 0


# ---------------------------------------------------------------------------
# _run_recompute_snapshots — single session for the whole run; run_id is created by the
# caller (admin.py) before enqueue, this core only ever reports progress onto it.
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_run_recompute_snapshots_no_trading_days():
    import app.tasks.snapshots as mod

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    trading_result = MagicMock()
    trading_result.all.return_value = []
    mock_db.execute = AsyncMock(return_value=trading_result)
    session_factory = _make_full_session(mock_db)

    with patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[]), \
         patch("app.tasks.snapshots.compute_daily_snapshot", new_callable=AsyncMock) as mock_snap:
        result = await mod._run_recompute_snapshots("2025-01-01", "2025-01-07", run_id=1)

    mock_snap.assert_not_called()
    assert result == {"total": 0}


@pytest.mark.asyncio
async def test_run_recompute_snapshots_propagates_exception_unchanged():
    """A failure fetching portfolios/trading days propagates as-is — the caller (pgq_app.py's
    entrypoint handler) is responsible for catching it and recording job_runs failure, not
    this core."""
    import app.tasks.snapshots as mod

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    trading_result = MagicMock()
    trading_result.all.return_value = []
    mock_db.execute = AsyncMock(return_value=trading_result)
    session_factory = _make_full_session(mock_db)

    with patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.get_all_portfolios",
               new_callable=AsyncMock, side_effect=RuntimeError("portfolios unavailable")):
        with pytest.raises(RuntimeError, match="portfolios unavailable"):
            await mod._run_recompute_snapshots("2025-01-01", "2025-01-07", run_id=1)


@pytest.mark.asyncio
async def test_run_recompute_snapshots_updates_progress_and_computes(engine):
    """2 trading days, 1 portfolio: compute_daily_snapshot called twice, job_runs.
    update_progress called once per day against a real row (engine fixture guarantees the
    schema exists — this is a real DB write, matching this module's established convention
    for job_runs-touching tests, see job_runs.py's own module docstring)."""
    import app.tasks.snapshots as mod

    portfolio = _make_portfolio(5)
    trading_days = [date(2025, 1, 2), date(2025, 1, 3)]

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    mock_db.commit = AsyncMock()
    trading_result = MagicMock()
    trading_result.all.return_value = [(d,) for d in trading_days]
    mock_db.execute = AsyncMock(return_value=trading_result)
    session_factory = _make_full_session(mock_db)

    snap_mock = AsyncMock()
    run_id = await job_runs.start_run("recompute_snapshots_range", trigger="on_demand")

    with patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[portfolio]), \
         patch("app.tasks.snapshots.compute_daily_snapshot", snap_mock):
        result = await mod._run_recompute_snapshots("2025-01-01", "2025-01-07", run_id)

    assert snap_mock.call_count == 2
    assert result == {"total": 2}

    run = await job_runs.get_by_id(run_id)
    assert run.current_step == 2
    assert run.total_steps == 2
    assert run.current_label == "2025-01-03"


@pytest.mark.asyncio
async def test_run_recompute_snapshots_exception_per_portfolio_continues():
    """If compute_daily_snapshot raises for a portfolio, the run continues silently (matches
    the old Celery task's per-portfolio exception swallowing)."""
    import app.tasks.snapshots as mod

    portfolio = _make_portfolio(8)
    trading_days = [date(2025, 2, 3)]

    mock_eng = _make_engine_mock()
    mock_db = AsyncMock()
    mock_db.commit = AsyncMock()
    trading_result = MagicMock()
    trading_result.all.return_value = [(d,) for d in trading_days]
    mock_db.execute = AsyncMock(return_value=trading_result)
    session_factory = _make_full_session(mock_db)

    snap_mock = AsyncMock(side_effect=RuntimeError("compute failed"))

    with patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory), \
         patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[portfolio]), \
         patch("app.tasks.snapshots.compute_daily_snapshot", snap_mock), \
         patch("app.tasks.job_runs.update_progress", new_callable=AsyncMock):
        # Must not raise
        result = await mod._run_recompute_snapshots("2025-02-01", "2025-02-28", run_id=1)

    assert snap_mock.call_count == 1
    assert result == {"total": 1}


@pytest.mark.asyncio
async def test_recompute_days_adds_snapshot_dates_without_prices(db_session):
    """A recompute covers every weekday holding a price plus every date that already has a
    snapshot, so a snapshot written on a bank holiday (no price) is recomputed too instead of
    keeping the state it was first computed from."""
    from app.models.portfolio import Portfolio
    from app.models.price import AssetPrice
    from app.models.product import Product
    from app.models.snapshot import DailySnapshot
    from app.tasks.snapshots import recompute_days

    portfolio = Portfolio(name=f"RecomputeDays-{id(db_session)}")
    db_session.add_all([portfolio, Product(ticker="RCD.TEST", name="Recompute days", category="Actif")])
    await db_session.flush()
    # 2030-01-01 is a Tuesday holiday with no price; 2030-01-05 a Saturday with a price.
    db_session.add_all([
        AssetPrice(ticker="RCD.TEST", date=date(2030, 1, 2), price=1.0, currency="EUR"),
        AssetPrice(ticker="RCD.TEST", date=date(2030, 1, 5), price=1.0, currency="EUR"),
        DailySnapshot(portfolio_id=portfolio.id, date=date(2030, 1, 1), total_eur=10.0),
        DailySnapshot(portfolio_id=portfolio.id, date=date(2030, 1, 2), total_eur=10.0),
        DailySnapshot(portfolio_id=portfolio.id, date=date(2030, 2, 1), total_eur=10.0),
    ])
    await db_session.flush()

    days = await recompute_days(db_session, date(2030, 1, 1), date(2030, 1, 31))

    assert days == [date(2030, 1, 1), date(2030, 1, 2)]
