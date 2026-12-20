# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for app/tasks/snapshots.py.

Every core runs on one task_session() for the whole run, called by PgQueuer handlers (see
app/tasks/pgq_app.py and test_pgq_app.py; pgq_app.py's module docstring explains why nesting
asyncio.run() inside a PgQueuer handler crashes). The daily, gap-filling and range-recompute
cores compute each (portfolio, date) snapshot on its own, rolling a failed one back and
reporting its day.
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

def _patch_task_session(mod, mock_db):
    """Points the module's task_session at a fake one yielding mock_db."""
    return patch.object(mod, "task_session", _make_full_session(mock_db))


async def test_monthly_task_computes_every_portfolio_then_commits_once():
    """One monthly snapshot per portfolio on the given date, then one commit."""
    import app.tasks.snapshots as mod

    mock_db = AsyncMock()
    with _patch_task_session(mod, mock_db), \
         patch.object(mod, "get_all_portfolios", new_callable=AsyncMock,
                      return_value=[_make_portfolio(1), _make_portfolio(2)]), \
         patch.object(mod, "compute_monthly_snapshot", new_callable=AsyncMock) as mock_snap:
        await mod._compute_monthly_snapshots_all_users("2025-03-10")

    assert [c.kwargs for c in mock_snap.call_args_list] == [
        {"portfolio_id": 1, "snap_date": date(2025, 3, 10)},
        {"portfolio_id": 2, "snap_date": date(2025, 3, 10)},
    ]
    mock_db.commit.assert_awaited_once()


async def test_monthly_task_defaults_to_today():
    import app.tasks.snapshots as mod

    with _patch_task_session(mod, AsyncMock()), \
         patch.object(mod, "get_all_portfolios", new_callable=AsyncMock, return_value=[_make_portfolio(7)]), \
         patch.object(mod, "compute_monthly_snapshot", new_callable=AsyncMock) as mock_snap:
        await mod._compute_monthly_snapshots_all_users(None)

    assert mock_snap.call_args.kwargs == {"portfolio_id": 7, "snap_date": date.today()}


async def _run_daily_task(target_date_str, days_from_result=None, compute_side_effect=None):
    """Runs the daily task against mocked portfolios 1 and 2; returns (result, compute mock,
    days_from mock, db mock)."""
    import app.tasks.snapshots as mod

    mock_db = AsyncMock()
    with _patch_task_session(mod, mock_db), \
         patch.object(mod, "get_all_portfolios", new_callable=AsyncMock,
                      return_value=[_make_portfolio(1), _make_portfolio(2)]), \
         patch.object(mod, "days_from", new_callable=AsyncMock, return_value=days_from_result) as mock_days, \
         patch.object(mod, "compute_daily_snapshot", new_callable=AsyncMock,
                      side_effect=compute_side_effect) as mock_snap:
        result = await mod._compute_daily_snapshots_all_users(target_date_str)
    return result, mock_snap, mock_days, mock_db


async def test_daily_task_without_a_date_computes_today_only():
    """The evening schedule: today's snapshot of every portfolio, each committed on its own."""
    result, mock_snap, mock_days, mock_db = await _run_daily_task(None)

    mock_days.assert_not_awaited()
    assert [c.kwargs for c in mock_snap.call_args_list] == [
        {"portfolio_id": 1, "snap_date": date.today()},
        {"portfolio_id": 2, "snap_date": date.today()},
    ]
    assert mock_db.commit.await_count == 2
    assert result == {"status": "success", "total_tickers": 1, "succeeded": 1, "failed_tickers": []}


async def test_daily_task_with_a_date_recomputes_every_day_from_it():
    """A transaction change: every day from its date (days_from), not just that one date."""
    days = [date(2025, 3, 10), date(2025, 3, 11)]
    result, mock_snap, mock_days, _ = await _run_daily_task("2025-03-10", days_from_result=days)

    assert mock_days.await_args.args[1] == date(2025, 3, 10)
    assert [(c.kwargs["portfolio_id"], c.kwargs["snap_date"]) for c in mock_snap.call_args_list] == [
        (1, days[0]), (2, days[0]), (1, days[1]), (2, days[1]),
    ]
    assert result["status"] == "success" and result["succeeded"] == 2


async def test_daily_task_rolls_back_a_failed_snapshot_and_reports_its_day():
    """A failure is rolled back so the next snapshot still runs, and its day is reported."""
    days = [date(2025, 3, 10), date(2025, 3, 11)]
    result, mock_snap, _, mock_db = await _run_daily_task(
        "2025-03-10", days_from_result=days, compute_side_effect=[None, RuntimeError("boom"), None, None],
    )

    assert mock_snap.await_count == 4
    mock_db.rollback.assert_awaited_once()
    assert result == {"status": "partial", "total_tickers": 2, "succeeded": 1, "failed_tickers": ["2025-03-10"]}


async def test_days_from_adds_the_start_date_to_the_recompute_days_until_today():
    """The transaction's own date always (even without prices, as before), plus every
    recompute day from it to today."""
    import app.tasks.snapshots as mod

    start = date(2025, 3, 8)  # a Saturday, no price
    with patch.object(mod, "recompute_days", new_callable=AsyncMock,
                      return_value=[date(2025, 3, 10), date(2025, 3, 11)]) as mock_days:
        days = await mod.days_from("db", start)

    mock_days.assert_awaited_once_with("db", start, date.today())
    assert days == [start, date(2025, 3, 10), date(2025, 3, 11)]


# ---------------------------------------------------------------------------
# _run_fill_missing_snapshots — single session for the whole run (issue #66 step 4)
# ---------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def _no_cash_backfill():
    """These tests drive _run_fill_missing_snapshots with a mocked session; the cash backfill
    it ends with runs real queries, tested on its own in test_snapshot_cash.py."""
    with patch("app.tasks.snapshots.backfill_snapshot_cash", new_callable=AsyncMock, return_value=0) as m:
        yield m


async def test_run_fill_missing_snapshots_ends_with_the_cash_backfill(_no_cash_backfill):
    import app.tasks.snapshots as mod

    mock_db = AsyncMock()
    with patch("app.tasks.snapshots.get_all_portfolios", new_callable=AsyncMock, return_value=[]), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=_make_engine_mock()), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=_make_full_session(mock_db)):
        await mod._run_fill_missing_snapshots()

    _no_cash_backfill.assert_awaited_once_with(mock_db)
    mock_db.commit.assert_awaited_once()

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
    assert result == {"status": "success", "total_tickers": 0, "succeeded": 0, "failed_tickers": []}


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


async def test_run_recompute_snapshots_reports_progress_on_its_own_session(engine):
    """2 days, 1 portfolio: compute_daily_snapshot called twice, and each day's progress
    written to the real job_runs row through the task's own session (no engine per day)."""
    import app.tasks.snapshots as mod

    run_id = await job_runs.start_run("recompute_snapshots_range", trigger="on_demand")
    with patch.object(mod, "recompute_days", new_callable=AsyncMock,
                      return_value=[date(2025, 1, 2), date(2025, 1, 3)]), \
         patch.object(mod, "get_all_portfolios", new_callable=AsyncMock, return_value=[_make_portfolio(5)]), \
         patch.object(mod, "compute_daily_snapshot", new_callable=AsyncMock) as snap_mock, \
         patch.object(job_runs, "_make_session", side_effect=AssertionError("no engine per day")):
        result = await mod._run_recompute_snapshots("2025-01-01", "2025-01-07", run_id)

    assert snap_mock.call_count == 2
    assert result == {"status": "success", "total_tickers": 2, "succeeded": 2, "failed_tickers": []}
    run = await job_runs.get_by_id(run_id)
    assert (run.current_step, run.total_steps, run.current_label) == (2, 2, "2025-01-03")


@pytest.mark.parametrize("side_effect, expected", [
    ([RuntimeError("compute failed"), None],
     {"status": "partial", "total_tickers": 2, "succeeded": 1, "failed_tickers": ["2025-02-03"]}),
    (RuntimeError("compute failed"),
     {"status": "failed", "total_tickers": 2, "succeeded": 0, "failed_tickers": ["2025-02-03", "2025-02-04"]}),
], ids=["partial", "failed"])
async def test_run_recompute_snapshots_rolls_back_and_reports_a_failed_day(side_effect, expected):
    """A failed snapshot is rolled back (the session stays usable for the next one) and its day
    reported, so the run ends partial or failed, never a silent success."""
    import app.tasks.snapshots as mod

    mock_db = AsyncMock()
    with _patch_task_session(mod, mock_db), \
         patch.object(mod, "recompute_days", new_callable=AsyncMock,
                      return_value=[date(2025, 2, 3), date(2025, 2, 4)]), \
         patch.object(mod, "get_all_portfolios", new_callable=AsyncMock, return_value=[_make_portfolio(8)]), \
         patch.object(mod, "compute_daily_snapshot", new_callable=AsyncMock, side_effect=side_effect), \
         patch.object(job_runs, "record_progress", new_callable=AsyncMock) as progress:
        result = await mod._run_recompute_snapshots("2025-02-01", "2025-02-28", run_id=1)

    assert result == expected
    assert mock_db.rollback.await_count == len(expected["failed_tickers"])
    assert [c.args[1:] for c in progress.await_args_list] == [(1, 1, 2, "2025-02-03"), (1, 2, 2, "2025-02-04")]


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
