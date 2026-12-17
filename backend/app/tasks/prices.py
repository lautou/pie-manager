# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Live price refresh — runs every 15 min via PgQueuer (see app/tasks/pgq_app.py).

Strategy:
  - Parallel HTTP calls to query1.finance.yahoo.com/v8/finance/chart/{ticker}
  - regularMarketPrice → real-time quote during market hours, last close otherwise
  - Exponential backoff on 429; individual ticker failures recorded in job_runs
"""

import asyncio
from datetime import date

import httpx
from sqlalchemy import text

from app.tasks.refresh_common import empty_sync_result, sync_result, task_session, utc_now_iso
from app.tasks.yahoo_fetch import fetch_yahoo_chart
from app.services.cash_service import is_cash_ticker
from app.services.price_service import get_active_tickers


# ---------------------------------------------------------------------------
# Core async fetch
# ---------------------------------------------------------------------------

async def _fetch_ticker(client: httpx.AsyncClient, ticker: str) -> tuple[str, float | None, str | None]:
    """Returns (ticker, price_or_None, error_or_None) — thin parsing wrapper around the
    shared fetch_yahoo_chart (retry/backoff is tested directly there, see test_yahoo_fetch.py)."""
    ticker, result, error = await fetch_yahoo_chart(client, ticker, timeout=10.0)
    if result is None:
        return ticker, None, error
    price = result.get("meta", {}).get("regularMarketPrice")
    if price is None:
        return ticker, None, "regularMarketPrice missing"
    return ticker, round(float(price), 4), None


async def _run_price_refresh() -> dict:
    """
    Fetches all active tickers in parallel, writes results to DB.
    Returns a sync-status dict.
    """
    started_at = utc_now_iso()
    today = date.today()

    to_fetch = _tickers_to_fetch(await _load_active_tickers())
    if not to_fetch:
        return empty_sync_result(started_at)

    results = await _fetch_all(to_fetch)
    succeeded, failed = await _store_prices(to_fetch, results, today)
    return sync_result(started_at, len(to_fetch), succeeded, failed)


async def _load_active_tickers() -> list[tuple[str, str]]:
    async with task_session() as db:
        tickers_currencies = await get_active_tickers(db)
        await db.commit()  # keeps the rate products get_active_tickers may have created
    return tickers_currencies


def _tickers_to_fetch(tickers_currencies: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Deduplicated (ticker, currency) pairs, cash tickers skipped, first occurrence kept."""
    seen: set[str] = set()
    to_fetch: list[tuple[str, str]] = []
    for ticker, currency in tickers_currencies:
        if is_cash_ticker(ticker) or ticker in seen:
            continue
        seen.add(ticker)
        to_fetch.append((ticker, currency))
    return to_fetch


async def _fetch_all(to_fetch: list[tuple[str, str]]) -> list[tuple[str, float | None, str | None]]:
    """Parallel fetch — all tickers at once (like UrlFetchApp.fetchAll)."""
    async with httpx.AsyncClient() as client:
        tasks = [_fetch_ticker(client, ticker) for ticker, _ in to_fetch]
        return await asyncio.gather(*tasks)


def _is_glitch(price: float, prev: float | None) -> bool:
    """Glitch guard: a new price more than ×10 away from the previous day's (catches Yahoo
    returning ×100 scale errors)."""
    return bool(prev and prev > 0 and not (0.1 <= price / prev <= 10.0))


async def _store_prices(
    to_fetch: list[tuple[str, str]],
    results: list[tuple[str, float | None, str | None]],
    today: date,
) -> tuple[list[str], list[str]]:
    """Writes today's successful prices, returns (succeeded tickers, failed labels)."""
    currency_map = {ticker: currency for ticker, currency in to_fetch}
    succeeded: list[str] = []
    failed: list[str] = []

    async with task_session() as db:
        prev_prices = await _previous_prices(db, [t for t, _ in to_fetch], today)
        for ticker, price, error in results:
            if price is None:
                failed.append(ticker)
                continue
            prev = prev_prices.get(ticker)
            if _is_glitch(price, prev):
                failed.append(f"{ticker}(glitch:{price:.4f}vs{prev:.4f})")
                continue
            await db.execute(text("""
                INSERT INTO asset_prices (ticker, date, price, currency, source)
                VALUES (:ticker, :date, :price, :currency, 'yfinance')
                ON CONFLICT ON CONSTRAINT uq_asset_price_ticker_date
                DO UPDATE SET price = EXCLUDED.price, source = EXCLUDED.source
            """), {
                "ticker": ticker,
                "date": today,
                "price": price,
                "currency": currency_map.get(ticker, "EUR"),
            })
            succeeded.append(ticker)
        await db.commit()
    return succeeded, failed


async def _previous_prices(db, tickers: list[str], today: date) -> dict[str, float]:
    """Each ticker's latest price before today, in one query, for the glitch guard."""
    prev_rows = await db.execute(text("""
        SELECT DISTINCT ON (ticker) ticker, price
        FROM asset_prices
        WHERE ticker = ANY(:tickers) AND date < :today
        ORDER BY ticker, date DESC
    """), {"tickers": tickers, "today": today})
    return {row.ticker: row.price for row in prev_rows}
