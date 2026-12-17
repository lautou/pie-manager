# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Non-regression tests for the macro indicators refresh task (app/tasks/macro_indicators.py).

Tested without real network calls — Yahoo Finance responses are mocked, mirroring the
pattern in test_price_sync.py / test_etf_holdings_task.py. Key invariants:
  1. _run_macro_indicators_refresh fetches every configured series (default tickers, then each
     region's equity and bond) over the full daily window and replaces each fetched series.
  2. A failed fetch is reported as "series(ticker):error" and leaves the others stored.

fetch_yahoo_history's own retry/backoff/parsing mechanics are tested once, generically, in
test_yahoo_fetch.py. This module's PgQueuer entrypoint/schedule wrappers (issue #66 step 3)
are tested in test_pgq_app.py — refresh_macro_indicators no longer exists as a separate
Celery task function here.
"""

import pytest
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch

from app.models.macro_indicator import MacroRegion
from app.tasks.macro_indicators import _run_macro_indicators_refresh


# ---------------------------------------------------------------------------
# Helpers shared across tests
# ---------------------------------------------------------------------------

def _make_db_mocks():
    mock_db = AsyncMock()
    mock_db.execute = AsyncMock()
    mock_db.commit = AsyncMock()

    session_instance = AsyncMock()
    session_instance.__aenter__ = AsyncMock(return_value=mock_db)
    session_instance.__aexit__ = AsyncMock(return_value=False)
    session_factory = MagicMock(return_value=session_instance)

    mock_eng = MagicMock()
    mock_eng.dispose = AsyncMock()

    return mock_eng, session_factory, mock_db


def _make_httpx_mock():
    mock_client_obj = AsyncMock()
    mock_httpx = MagicMock()
    mock_httpx.AsyncClient.return_value.__aenter__ = AsyncMock(return_value=mock_client_obj)
    mock_httpx.AsyncClient.return_value.__aexit__ = AsyncMock(return_value=False)
    return mock_httpx, mock_client_obj


_SETTINGS = {"oil": "CL=F", "gold": "GC=F", "ma_years": 7.0}

_REGIONS = [
    MacroRegion(code="us", label="États-Unis", equity_ticker="^SPXEW", bond_ticker="GOVT"),
    MacroRegion(code="fr", label="France", equity_ticker="^FCHI", bond_ticker="MTE.PA"),
    MacroRegion(code="world", label="Monde", equity_ticker="MWEQ.L", bond_ticker="BNDW"),
]


# ---------------------------------------------------------------------------
# _run_macro_indicators_refresh
# ---------------------------------------------------------------------------

_TICKERS = ["CL=F", "GC=F", "^SPXEW", "GOVT", "^FCHI", "MTE.PA", "MWEQ.L", "BNDW"]
_SERIES = ["oil", "gold", "us_equity", "us_bond", "fr_equity", "fr_bond", "world_equity", "world_bond"]
_POINTS = [(date(2020, 1, 1), 1.0)]
_HISTORY_FLOOR_TS = int(datetime(2000, 1, 1, tzinfo=timezone.utc).timestamp())


async def _run(errors: dict[str, str]):
    """Run the refresh with every ticker fetched, except those in `errors` (ticker -> error)."""
    mock_eng, session_factory, mock_db = _make_db_mocks()
    mock_httpx, client = _make_httpx_mock()
    fetch_results = [
        (t, None, errors[t]) if t in errors else (t, _POINTS, None) for t in _TICKERS
    ]
    with patch("app.tasks.macro_indicators.list_regions", new_callable=AsyncMock, return_value=_REGIONS), \
         patch("app.tasks.macro_indicators.get_macro_settings", new_callable=AsyncMock, return_value=_SETTINGS), \
         patch("app.tasks.macro_indicators.fetch_yahoo_history", side_effect=fetch_results) as mock_fetch, \
         patch("app.tasks.macro_indicators.replace_series_prices", new_callable=AsyncMock) as mock_replace, \
         patch("app.tasks.macro_indicators.httpx", mock_httpx), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory):
        before = int(datetime.now(timezone.utc).timestamp())
        result = await _run_macro_indicators_refresh()
        after = int(datetime.now(timezone.utc).timestamp())
    return result, mock_fetch, mock_replace, mock_db, mock_eng, client, (before, after)


@pytest.mark.asyncio
async def test_run_refresh_fetches_every_series_over_the_full_window_and_stores_each():
    result, mock_fetch, mock_replace, mock_db, mock_eng, client, (before, after) = await _run({})

    assert [c.args[1] for c in mock_fetch.call_args_list] == _TICKERS
    for call in mock_fetch.call_args_list:
        assert call.args[0] is client
        assert call.args[2] == _HISTORY_FLOOR_TS
        assert before <= call.args[3] <= after
    assert [c.args[1:] for c in mock_replace.call_args_list] == [(s, _POINTS) for s in _SERIES]
    mock_db.commit.assert_awaited_once()
    # One short-lived engine for the load phase, one for the store phase.
    assert mock_eng.dispose.await_count == 2
    assert {k: v for k, v in result.items() if k not in ("started_at", "finished_at")} == {
        "status": "success", "total_tickers": 8, "succeeded": 8, "failed_tickers": [],
    }
    assert result["started_at"] <= result["finished_at"]


@pytest.mark.asyncio
@pytest.mark.parametrize("errors, status, stored, failed", [
    ({"GOVT": "HTTP 500"}, "partial", [s for s in _SERIES if s != "us_bond"], ["us_bond(GOVT):HTTP 500"]),
    ({t: "boom" for t in _TICKERS}, "failed", [], [f"{s}({t}):boom" for s, t in zip(_SERIES, _TICKERS)]),
], ids=["one-fails", "all-fail"])
async def test_run_refresh_reports_failed_series_and_stores_the_others(errors, status, stored, failed):
    result, _, mock_replace, mock_db, *_ = await _run(errors)

    assert [c.args[1] for c in mock_replace.call_args_list] == stored
    mock_db.commit.assert_awaited_once()
    assert result["status"] == status
    assert result["succeeded"] == len(stored)
    assert result["failed_tickers"] == failed
