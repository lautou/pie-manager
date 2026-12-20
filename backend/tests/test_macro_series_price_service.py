# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Non-regression tests for the shared (series, date, value) time-series storage
(app/services/macro_series_price_service.py).

replace_series_prices tests moved here from test_macro_indicators_service.py when the
function was extracted; get_series (formerly private _get_series) now gets a direct test
of its own instead of only being exercised indirectly via compute_ratio_indicator.
"""
from datetime import date

import pytest
from sqlalchemy import event, select

from app.models.macro_indicator import MacroSeriesPrice
from app.models.system_setting import SystemSetting
from app.services.macro_series_price_service import (
    SERIES_VERSION_KEY, get_series, replace_series_prices, series_cache,
)


# ---------------------------------------------------------------------------
# replace_series_prices
# ---------------------------------------------------------------------------

async def test_replace_series_prices_empty_points_is_noop(db_session):
    await replace_series_prices(db_session, "us_equity", [])
    result = await db_session.execute(select(MacroSeriesPrice))
    assert result.scalars().all() == []


async def test_replace_series_prices_upserts_on_conflict(db_session):
    await replace_series_prices(db_session, "us_equity", [(date(2020, 1, 1), 100.0), (date(2020, 1, 2), 200.0)])
    await db_session.flush()

    # Re-fetch with an updated value for one date and a new date for the other series call —
    # must update the existing row in place, not duplicate it.
    await replace_series_prices(db_session, "us_equity", [(date(2020, 1, 1), 111.0)])
    await db_session.flush()

    result = await db_session.execute(
        select(MacroSeriesPrice).where(MacroSeriesPrice.series == "us_equity").order_by(MacroSeriesPrice.date)
    )
    rows = result.scalars().all()
    assert [(r.date, r.value) for r in rows] == [(date(2020, 1, 1), 111.0), (date(2020, 1, 2), 200.0)]


# ---------------------------------------------------------------------------
# get_series
# ---------------------------------------------------------------------------

async def test_get_series_empty_returns_empty_dict(db_session):
    assert await get_series(db_session, "unknown_series") == {}


async def test_get_series_returns_date_value_dict_ordered_by_date(db_session):
    await replace_series_prices(db_session, "oil", [(date(2020, 1, 2), 50.0), (date(2020, 1, 1), 48.0)])
    await db_session.flush()
    result = await get_series(db_session, "oil")
    assert result == {date(2020, 1, 1): 48.0, date(2020, 1, 2): 50.0}


# ---------------------------------------------------------------------------
# get_series cache
# ---------------------------------------------------------------------------

async def _count_series_reads(db_session, calls):
    """How many times `calls` makes get_series read macro_series_prices from the database."""
    reads = 0

    def _count(conn, cursor, statement, *args):
        nonlocal reads
        reads += "FROM macro_series_prices" in statement

    sync_engine = db_session.bind.sync_engine
    event.listen(sync_engine, "before_cursor_execute", _count)
    try:
        await calls()
    finally:
        event.remove(sync_engine, "before_cursor_execute", _count)
    return reads


async def test_get_series_reads_a_series_once_until_it_changes(db_session):
    await replace_series_prices(db_session, "oil", [(date(2020, 1, 1), 48.0)])
    await db_session.flush()

    async def read_twice():
        assert await get_series(db_session, "oil") == {date(2020, 1, 1): 48.0}
        assert await get_series(db_session, "oil") == {date(2020, 1, 1): 48.0}
    assert await _count_series_reads(db_session, read_twice) == 1

    # Any write stores a new version token, so the next read sees the new value.
    await replace_series_prices(db_session, "gold", [(date(2020, 1, 1), 1500.0)])
    await replace_series_prices(db_session, "oil", [(date(2020, 1, 1), 50.0)])
    await db_session.flush()

    async def read_again():
        assert await get_series(db_session, "oil") == {date(2020, 1, 1): 50.0}
    assert await _count_series_reads(db_session, read_again) == 1


async def test_get_series_returns_a_read_only_mapping(db_session):
    await replace_series_prices(db_session, "oil", [(date(2020, 1, 1), 48.0)])
    await db_session.flush()
    series = await get_series(db_session, "oil")
    with pytest.raises(TypeError):
        series[date(2020, 1, 2)] = 49.0  # type: ignore[index]


async def test_replace_series_prices_stores_a_new_version_token_each_time(db_session):
    async def token():
        return await db_session.scalar(select(SystemSetting.value).where(SystemSetting.key == SERIES_VERSION_KEY))

    assert await token() is None
    await replace_series_prices(db_session, "oil", [(date(2020, 1, 1), 48.0)])
    first = await token()
    await replace_series_prices(db_session, "oil", [(date(2020, 1, 1), 48.0)])
    assert first is not None and await token() not in (None, first)


def test_series_cache_clear_forgets_everything():
    series_cache.get("v1", "oil")
    series_cache.put("oil", {date(2020, 1, 1): 48.0})
    series_cache.clear()
    assert series_cache.get("v1", "oil") is None
