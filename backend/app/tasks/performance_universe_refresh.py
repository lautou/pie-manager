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
from app.tasks.refresh_common import empty_sync_result, sync_result, task_session, utc_now_iso
from app.tasks.yahoo_fetch import fetch_yahoo_history

HISTORY_WINDOW_DAYS = 450  # trailing 1 year + buffer for weekends/holidays/retry lag


async def run_performance_universe_refresh(
    universe: PerformanceUniverse,
    list_configs: Callable[..., Awaitable[Sequence[PerformanceConfigRow]]],
) -> dict:
    started_at = utc_now_iso()
    period1, period2 = _history_window(datetime.now(timezone.utc))

    async with task_session() as db:
        configs = await list_configs(db)

    tickers_by_series = _tickers_by_series(universe, configs)
    if not tickers_by_series:
        return empty_sync_result(started_at)

    async with httpx.AsyncClient() as client:
        results = await asyncio.gather(
            *[fetch_yahoo_history(client, ticker, period1, period2) for ticker in tickers_by_series.values()]
        )

    succeeded, failed = await _store_series(results, tickers_by_series)
    return sync_result(started_at, len(tickers_by_series), succeeded, failed)


def _history_window(now: datetime) -> tuple[int, int]:
    """(period1, period2) Unix timestamps of the trailing HISTORY_WINDOW_DAYS up to `now`."""
    period1 = int((now - timedelta(days=HISTORY_WINDOW_DAYS)).timestamp())
    return period1, int(now.timestamp())


def _tickers_by_series(
    universe: PerformanceUniverse, configs: Sequence[PerformanceConfigRow],
) -> dict[str, str]:
    """Each row's index series, plus one FX-to-EUR series per distinct non-EUR currency."""
    tickers_by_series = {universe.series_key(c.code): c.index_ticker for c in configs}
    fx_currencies = {c.currency for c in configs if c.currency != "EUR"}
    for currency in fx_currencies:
        tickers_by_series[fx_series_key(currency)] = fx_ticker(currency)
    return tickers_by_series


async def _store_series(results, tickers_by_series: dict[str, str]) -> tuple[list[str], list[str]]:
    """Replaces each fetched series' prices, returns (succeeded series, failed labels)."""
    series_by_ticker = {ticker: series for series, ticker in tickers_by_series.items()}
    succeeded: list[str] = []
    failed: list[str] = []
    async with task_session() as db:
        for ticker, points, error in results:
            series = series_by_ticker[ticker]
            if points is None:
                failed.append(f"{series}({ticker}):{error}")
                continue
            await replace_series_prices(db, series, points)
            succeeded.append(series)
        await db.commit()
    return succeeded, failed
