# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Macro indicators daily refresh — runs once a day via PgQueuer (see app/tasks/pgq_app.py).

Strategy:
  - Same unauthenticated query1.finance.yahoo.com/v8/finance/chart/{ticker} endpoint as
    app/tasks/prices.py (no crumb/session needed, unlike app/tasks/etf_holdings.py) — fetch
    logic lives in the shared app/tasks/yahoo_fetch.py.
  - Full daily history is fetched every run (not just "today"), using explicit period1/period2
    Unix timestamps with interval=1d. This is deliberate: requesting range=max&interval=1d
    gets silently downsampled by Yahoo to ~monthly granularity for long spans (confirmed:
    only ~168 points over 42 years of ^GSPC), while an explicit period1/period2 window
    returns true, uncapped daily data. Refetching the full history every run is cheap
    (~6500 rows/series) and self-heals any gap or Yahoo revision — no separate
    backfill-vs-daily-delta logic needed.
"""

import asyncio
from datetime import date, datetime, timezone

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.tasks.refresh_common import sync_result, task_session, utc_now_iso
from app.tasks.yahoo_fetch import fetch_yahoo_history
from app.services.macro_indicators_service import (
    DEFAULT_TICKERS,
    get_macro_settings,
    list_regions,
)
from app.services.macro_series_price_service import replace_series_prices

# Comfortably before all 4 series' real Yahoo inception (^SPXEW 2006, ^TNX 1985,
# CL=F/GC=F 2000) — no need for per-ticker introspection of firstTradeDate.
HISTORY_FLOOR = date(2000, 1, 1)


# ---------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------

async def _tickers_by_series(db: AsyncSession) -> dict[str, str]:
    """Every series to refresh and its Yahoo ticker: the configured default series, then
    each region's equity and bond series."""
    macro_settings = await get_macro_settings(db)
    regions = await list_regions(db)
    tickers_by_series = {series: macro_settings[series] for series in DEFAULT_TICKERS}
    for region in regions:
        tickers_by_series[f"{region.code}_equity"] = region.equity_ticker
        tickers_by_series[f"{region.code}_bond"] = region.bond_ticker
    return tickers_by_series


def _history_window() -> tuple[int, int]:
    """Explicit period1/period2 Unix timestamps from HISTORY_FLOOR to now (see the module
    docstring for why range=max is not used)."""
    period1 = int(datetime(HISTORY_FLOOR.year, HISTORY_FLOOR.month, HISTORY_FLOOR.day, tzinfo=timezone.utc).timestamp())
    period2 = int(datetime.now(timezone.utc).timestamp())
    return period1, period2


async def _store_series(
    db: AsyncSession, tickers_by_series: dict[str, str], results: list,
) -> tuple[list[str], list[str]]:
    """Replace each fetched series' prices; returns (succeeded series, failure labels)."""
    series_by_ticker = {ticker: series for series, ticker in tickers_by_series.items()}
    succeeded: list[str] = []
    failed: list[str] = []
    for ticker, points, error in results:
        series = series_by_ticker[ticker]
        if points is None:
            failed.append(f"{series}({ticker}):{error}")
            continue
        await replace_series_prices(db, series, points)
        succeeded.append(series)
    await db.commit()
    return succeeded, failed


# ---------------------------------------------------------------------------
# Core async refresh
# ---------------------------------------------------------------------------

async def _run_macro_indicators_refresh() -> dict:
    started_at = utc_now_iso()
    period1, period2 = _history_window()

    async with task_session() as db:
        tickers_by_series = await _tickers_by_series(db)

    async with httpx.AsyncClient() as client:
        results = await asyncio.gather(
            *[fetch_yahoo_history(client, ticker, period1, period2) for ticker in tickers_by_series.values()]
        )

    async with task_session() as db:
        succeeded, failed = await _store_series(db, tickers_by_series, results)

    return sync_result(started_at, len(tickers_by_series), succeeded, failed)
