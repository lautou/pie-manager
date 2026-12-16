# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for the generic performance-universe code: app/services/performance_universe.py (the
computation) and app/tasks/performance_universe_refresh.py (the daily refresh), exercised with
a synthetic universe independent of the country/sector/bond wrappers. The per-universe test
files keep covering each wrapper end to end; the as-of/FX math matrix lives in
test_performance_math.py.
"""
from dataclasses import dataclass
from datetime import date
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.performance_universe import (
    PerformanceUniverse,
    UniversePerformanceResult,
    compute_universe_performance,
    fx_series_key,
    fx_ticker,
)
from app.tasks.performance_universe_refresh import run_performance_universe_refresh
from tests.helpers import FIXED_TODAY, ANCHOR_TARGET, make_fixed_today_fixture, seed_series_points as _seed

_fixed_today = make_fixed_today_fixture("app.services.performance_universe")


@dataclass
class _Row:
    code: str
    label: str
    index_ticker: str
    currency: str
    index_label: str


class _TestResult(UniversePerformanceResult):
    pass


_UNIVERSE = PerformanceUniverse(series_key_template="test_{code}_px", result_cls=_TestResult)


def _row(code: str, currency: str = "EUR") -> _Row:
    return _Row(code=code, label=code.upper(), index_ticker=f"{code.upper()}.T", currency=currency, index_label="Idx")


# ---------------------------------------------------------------------------
# Key/ticker conventions
# ---------------------------------------------------------------------------

def test_series_key_formats_code():
    assert _UNIVERSE.series_key("xx") == "test_xx_px"
    assert PerformanceUniverse("country_{code}_equity", _TestResult).series_key("us") == "country_us_equity"
    assert PerformanceUniverse("bond_{code}_govt", _TestResult).series_key("de") == "bond_de_govt"


def test_fx_conventions():
    assert fx_series_key("USD") == "fx_usd"
    assert fx_ticker("USD") == "USDEUR=X"


# ---------------------------------------------------------------------------
# compute_universe_performance
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_compute_empty_configs_returns_empty(db_session):
    assert await compute_universe_performance(db_session, _UNIVERSE, []) == []
    assert await compute_universe_performance(db_session, _UNIVERSE, [], top_n=3) == []


@pytest.mark.asyncio
async def test_compute_builds_universe_result_class_and_applies_fx(db_session):
    await _seed(db_session, "test_aa_px", [(ANCHOR_TARGET, 100.0), (FIXED_TODAY, 110.0)])
    await _seed(db_session, "fx_usd", [(ANCHOR_TARGET, 0.9), (FIXED_TODAY, 0.95)])

    results = await compute_universe_performance(db_session, _UNIVERSE, [_row("aa", "USD")])

    assert len(results) == 1
    r = results[0]
    assert type(r) is _TestResult
    assert (r.code, r.label, r.currency, r.index_label) == ("aa", "AA", "USD", "Idx")
    assert r.perf_pct == pytest.approx(((110.0 / 100.0) * (0.95 / 0.9) - 1) * 100)
    assert (r.latest_date, r.anchor_date) == (FIXED_TODAY, ANCHOR_TARGET)


@pytest.mark.asyncio
async def test_compute_excludes_row_without_valid_data(db_session):
    await _seed(db_session, "test_aa_px", [(ANCHOR_TARGET, 100.0)])
    assert await compute_universe_performance(db_session, _UNIVERSE, [_row("aa")]) == []


async def _seed_perfs(db_session, perfs: dict[str, float]) -> list[_Row]:
    for code, pct in perfs.items():
        await _seed(db_session, f"test_{code}_px", [(ANCHOR_TARGET, 100.0), (FIXED_TODAY, 100.0 + pct)])
    return [_row(code) for code in perfs]


@pytest.mark.asyncio
async def test_compute_without_top_n_returns_all_ascending(db_session):
    rows = await _seed_perfs(db_session, {"aa": 5.0, "bb": -3.0, "cc": 20.0})
    results = await compute_universe_performance(db_session, _UNIVERSE, rows)
    assert [r.code for r in results] == ["bb", "aa", "cc"]


@pytest.mark.asyncio
async def test_compute_with_top_n_keeps_best_then_sorts_ascending(db_session):
    rows = await _seed_perfs(db_session, {"aa": 5.0, "bb": -3.0, "cc": 20.0, "dd": 10.0})
    results = await compute_universe_performance(db_session, _UNIVERSE, rows, top_n=2)
    assert [r.code for r in results] == ["dd", "cc"]


@pytest.mark.asyncio
async def test_compute_top_n_larger_than_valid_rows_no_padding(db_session):
    rows = await _seed_perfs(db_session, {"aa": 5.0, "bb": -3.0})
    results = await compute_universe_performance(db_session, _UNIVERSE, rows, top_n=10)
    assert [r.code for r in results] == ["bb", "aa"]


# ---------------------------------------------------------------------------
# run_performance_universe_refresh
# ---------------------------------------------------------------------------

def _make_db_mocks():
    mock_db = AsyncMock()
    session_instance = AsyncMock()
    session_instance.__aenter__ = AsyncMock(return_value=mock_db)
    session_instance.__aexit__ = AsyncMock(return_value=False)
    session_factory = MagicMock(return_value=session_instance)
    mock_eng = MagicMock()
    mock_eng.dispose = AsyncMock()
    return mock_eng, session_factory, mock_db


def _make_httpx_mock():
    mock_httpx = MagicMock()
    mock_httpx.AsyncClient.return_value.__aenter__ = AsyncMock(return_value=AsyncMock())
    mock_httpx.AsyncClient.return_value.__aexit__ = AsyncMock(return_value=False)
    return mock_httpx


@pytest.mark.asyncio
async def test_refresh_no_rows_returns_empty_success():
    mock_eng, session_factory, _ = _make_db_mocks()
    list_configs = AsyncMock(return_value=[])
    with patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory):
        result = await run_performance_universe_refresh(_UNIVERSE, list_configs)
    list_configs.assert_awaited_once()
    assert result["status"] == "success"
    assert result["total_tickers"] == 0
    assert result["succeeded"] == 0
    assert result["failed_tickers"] == []


@pytest.mark.asyncio
async def test_refresh_uses_universe_series_keys_and_shared_fx():
    mock_eng, session_factory, mock_db = _make_db_mocks()
    rows = [_row("aa", "USD"), _row("bb", "USD"), _row("cc")]
    fetch_results = [
        ("AA.T", [(date(2026, 1, 1), 1.0)], None),
        ("BB.T", None, "boom"),
        ("CC.T", [(date(2026, 1, 1), 1.0)], None),
        ("USDEUR=X", [(date(2026, 1, 1), 0.9)], None),
    ]
    with patch("app.tasks.performance_universe_refresh.fetch_yahoo_history", side_effect=fetch_results) as mock_fetch, \
         patch("app.tasks.performance_universe_refresh.replace_series_prices", new_callable=AsyncMock) as mock_replace, \
         patch("app.tasks.performance_universe_refresh.httpx", _make_httpx_mock()), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", return_value=mock_eng), \
         patch("sqlalchemy.ext.asyncio.async_sessionmaker", return_value=session_factory):
        result = await run_performance_universe_refresh(_UNIVERSE, AsyncMock(return_value=rows))

    assert [c.args[1] for c in mock_fetch.call_args_list] == ["AA.T", "BB.T", "CC.T", "USDEUR=X"]
    assert [c.args[1] for c in mock_replace.call_args_list] == ["test_aa_px", "test_cc_px", "fx_usd"]
    assert result["status"] == "partial"
    assert result["total_tickers"] == 4
    assert result["succeeded"] == 3
    assert result["failed_tickers"] == ["test_bb_px(BB.T):boom"]
    mock_db.commit.assert_awaited_once()
