# SPDX-License-Identifier: AGPL-3.0-or-later
"""Direct tests of the pure steps the background refresh tasks are split into:
app/tasks/refresh_common.py's shared sync-status helpers, plus each task's own pure steps."""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.main import STARTUP_JOBS
from app.services.performance_universe import PerformanceUniverse
from app.tasks.performance_universe_refresh import (
    HISTORY_WINDOW_DAYS,
    _history_window,
    _tickers_by_series,
)
from app.tasks.prices import _is_glitch, _tickers_to_fetch
from app.tasks.refresh_common import (
    CRUMB_FAILED_ERROR,
    crumb_failed_result,
    empty_sync_result,
    refresh_status,
    sync_result,
    task_session,
)
from app.tasks.snapshots import FILL_FLOOR, _gap_start


@pytest.mark.parametrize("n_ok, failed, expected", [
    (3, [], "success"),
    (0, [], "success"),
    (2, ["X"], "partial"),
    (0, ["X"], "failed"),
])
def test_refresh_status(n_ok, failed, expected):
    assert refresh_status(n_ok, failed) == expected


def test_sync_result_counts_and_status():
    result = sync_result("2026-01-01T00:00:00+00:00", 3, ["A", "B"], ["C"])
    assert result["started_at"] == "2026-01-01T00:00:00+00:00"
    assert result["finished_at"]
    assert result["status"] == "partial"
    assert result["total_tickers"] == 3
    assert result["succeeded"] == 2
    assert result["failed_tickers"] == ["C"]
    assert "error" not in result


def test_empty_sync_result_is_a_success_over_nothing():
    result = empty_sync_result("s")
    assert (result["status"], result["total_tickers"], result["succeeded"], result["failed_tickers"]) == (
        "success", 0, 0, [],
    )


def test_crumb_failed_result():
    result = crumb_failed_result("s", 4)
    assert result["status"] == "failed"
    assert result["total_tickers"] == 4
    assert result["succeeded"] == 0
    assert result["failed_tickers"] == []
    assert result["error"] == CRUMB_FAILED_ERROR


@pytest.mark.asyncio
async def test_task_session_disposes_engine_even_on_error():
    mock_eng = MagicMock()
    mock_eng.dispose = AsyncMock()
    mock_db = MagicMock()
    session_cm = MagicMock()
    session_cm.__aenter__ = AsyncMock(return_value=mock_db)
    session_cm.__aexit__ = AsyncMock(return_value=False)
    with patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=MagicMock(return_value=session_cm)):
        with pytest.raises(RuntimeError):
            async with task_session() as db:
                assert db is mock_db
                raise RuntimeError("boom")
    mock_eng.dispose.assert_awaited_once()


def test_tickers_to_fetch_skips_cash_and_duplicates_keeping_order():
    pairs = [("B", "EUR"), ("LIQUIDITE.EURO", "EUR"), ("A", "USD"), ("B", "EUR")]
    assert _tickers_to_fetch(pairs) == [("B", "EUR"), ("A", "USD")]


@pytest.mark.parametrize("price, prev, expected", [
    (1.0, None, False),
    (1.0, 0.0, False),
    (5.0, 1.0, False),
    (10.0, 1.0, False),
    (0.1, 1.0, False),
    (10.5, 1.0, True),
    (0.05, 1.0, True),
])
def test_is_glitch(price, prev, expected):
    assert _is_glitch(price, prev) is expected


def test_history_window():
    now = datetime(2026, 6, 1, tzinfo=timezone.utc)
    period1, period2 = _history_window(now)
    assert period2 == int(now.timestamp())
    assert period1 == int((now - timedelta(days=HISTORY_WINDOW_DAYS)).timestamp())


def test_tickers_by_series_adds_one_fx_series_per_non_eur_currency():
    universe = PerformanceUniverse(series_key_template="t_{code}", result_cls=dict)
    configs = [
        SimpleNamespace(code="us", index_ticker="^GSPC", currency="USD"),
        SimpleNamespace(code="us2", index_ticker="^NDX", currency="USD"),
        SimpleNamespace(code="fr", index_ticker="^FCHI", currency="EUR"),
    ]
    result = _tickers_by_series(universe, configs)
    assert result == {
        universe.series_key("us"): "^GSPC",
        universe.series_key("us2"): "^NDX",
        universe.series_key("fr"): "^FCHI",
        "fx_usd": "USDEUR=X",
    }


def test_gap_start():
    assert _gap_start(None) == FILL_FLOOR
    assert _gap_start(date(2026, 3, 6)) == date(2026, 3, 7)


def test_startup_jobs_order():
    assert STARTUP_JOBS[:2] == ("fill_missing_snapshots", "refresh_prices_live")
    assert len(STARTUP_JOBS) == len(set(STARTUP_JOBS)) == 8
