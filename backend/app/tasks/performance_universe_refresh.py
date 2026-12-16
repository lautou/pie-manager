# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Generic daily refresh for a code-keyed performance universe (country equity indices,
sectors/asset classes, sovereign bonds) — each runs once a day via PgQueuer (see
app/tasks/pgq_app.py) through its own thin task module (country_performance.py,
sector_performance.py, bond_performance.py), which keeps the `_run_*_refresh` name pgq_app
imports and only supplies its universe and config-listing function.

Strategy:
  - Same shared Yahoo chart fetch as macro_indicators.py (app/tasks/yahoo_fetch.py).
  - Only needs a trailing ~1-year window (not full history since 2000, unlike
    macro_indicators.py's 7-year moving average) since the computation only ever compares
    "now" vs "~1 year ago" — see performance_math.py's ASOF_TOLERANCE_DAYS.
  - Fetches each row's index series plus one shared FX-to-EUR series per distinct non-EUR
    currency (deduped — two rows sharing a currency fetch it once), using the same
    f"{CCY}EUR=X" convention already established for portfolio forex positions (see
    CLAUDE.md's "Transaction conventions" — Cash instrument_type).
"""

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable, Sequence

import httpx

from app.services.macro_series_price_service import replace_series_prices
from app.services.performance_universe import PerformanceConfigRow, PerformanceUniverse, fx_series_key, fx_ticker
from app.tasks.yahoo_fetch import fetch_yahoo_history

HISTORY_WINDOW_DAYS = 450  # trailing 1 year + buffer for weekends/holidays/retry lag


async def run_performance_universe_refresh(
    universe: PerformanceUniverse,
    list_configs: Callable[..., Awaitable[Sequence[PerformanceConfigRow]]],
) -> dict:
    from app.core.config import settings
    from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker

    started_at = datetime.now(timezone.utc).isoformat()
    now = datetime.now(timezone.utc)
    period1 = int((now - timedelta(days=HISTORY_WINDOW_DAYS)).timestamp())
    period2 = int(now.timestamp())

    eng = create_async_engine(settings.database_url, echo=False, pool_size=2)
    Session = async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)
    try:
        async with Session() as db:
            configs = await list_configs(db)
    finally:
        await eng.dispose()

    tickers_by_series = {universe.series_key(c.code): c.index_ticker for c in configs}
    fx_currencies = {c.currency for c in configs if c.currency != "EUR"}
    for currency in fx_currencies:
        tickers_by_series[fx_series_key(currency)] = fx_ticker(currency)

    if not tickers_by_series:
        return {
            "started_at": started_at,
            "finished_at": datetime.now(timezone.utc).isoformat(),
            "status": "success",
            "total_tickers": 0,
            "succeeded": 0,
            "failed_tickers": [],
        }

    async with httpx.AsyncClient() as client:
        results = await asyncio.gather(
            *[fetch_yahoo_history(client, ticker, period1, period2) for ticker in tickers_by_series.values()]
        )

    series_by_ticker = {ticker: series for series, ticker in tickers_by_series.items()}
    succeeded: list[str] = []
    failed: list[str] = []

    eng2 = create_async_engine(settings.database_url, echo=False, pool_size=2)
    Session2 = async_sessionmaker(eng2, class_=AsyncSession, expire_on_commit=False)
    try:
        async with Session2() as db:
            for ticker, points, error in results:
                series = series_by_ticker[ticker]
                if points is None:
                    failed.append(f"{series}({ticker}):{error}")
                    continue
                await replace_series_prices(db, series, points)
                succeeded.append(series)
            await db.commit()
    finally:
        await eng2.dispose()

    total = len(tickers_by_series)
    n_ok = len(succeeded)
    status = "success" if not failed else ("partial" if n_ok > 0 else "failed")

    return {
        "started_at": started_at,
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "status": status,
        "total_tickers": total,
        "succeeded": n_ok,
        "failed_tickers": failed,
    }
