# SPDX-License-Identifier: AGPL-3.0-or-later
"""Storing a batch of fetched Yahoo histories into macro_series_prices, shared by the macro
indicators refresh and the performance-universe refreshes (country, sector, bond)."""

from collections.abc import Sequence

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.macro_series_price_service import replace_series_prices

# One fetch_yahoo_history result: (ticker, points or None, error or None).
FetchResult = tuple[str, list | None, str | None]


async def store_fetched_series(
    db: AsyncSession, tickers_by_series: dict[str, str], results: Sequence[FetchResult],
) -> tuple[list[str], list[str]]:
    """Replaces each fetched series' prices and commits; returns (succeeded series, failure
    labels "series(ticker):error").

    `results` come in the order of `tickers_by_series` (asyncio.gather keeps it) and are paired
    by position, never looked up by ticker: two series sharing a Yahoo ticker (two regions on
    the same bond ETF) each get stored, where a ticker -> series map kept only the last."""
    succeeded: list[str] = []
    failed: list[str] = []
    for (series, ticker), (_, points, error) in zip(tickers_by_series.items(), results, strict=True):
        if points is None:
            failed.append(f"{series}({ticker}):{error}")
            continue
        await replace_series_prices(db, series, points)
        succeeded.append(series)
    await db.commit()
    return succeeded, failed
