# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for /api/prices: list with filters and ordering, upsert, and the on-demand
fetch trigger.
"""

import pytest
from datetime import date
from unittest.mock import AsyncMock, MagicMock

from app.core.pgq import get_pgq_queries
from app.main import app as fastapi_app
from app.models.price import AssetPrice
from tests.factories import ensure_product


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


async def _ticker(db_session, label: str) -> str:
    """A product ticker unique to this test's session, created in the database."""
    ticker = f"PRC.{label}.{id(db_session)}"
    await ensure_product(db_session, ticker)
    return ticker


async def _seed(db_session, ticker: str, rows: list[tuple[date, float]], **fields) -> None:
    for price_date, price in rows:
        db_session.add(AssetPrice(ticker=ticker, date=price_date, price=price,
                                  currency="EUR", **fields))
    await db_session.flush()


async def _list(client, **params) -> list[dict]:
    r = await client.get("/api/prices/", params=params)
    assert r.status_code == 200, r.text
    return r.json()


async def _upsert(client, ticker: str, price_date: date, price: float,
                  currency: str = "EUR", source: str = "manual") -> dict:
    r = await client.post("/api/prices/", json={
        "ticker": ticker,
        "date": price_date.isoformat(),
        "price": price,
        "currency": currency,
        "source": source,
    })
    assert r.status_code == 201, r.text
    return r.json()


# ---------------------------------------------------------------------------
# GET /api/prices/ — list with filters
# ---------------------------------------------------------------------------

async def test_list_prices_no_filter(client, db_session):
    ticker = await _ticker(db_session, "LIST")
    await _seed(db_session, ticker, [(date(2025, 1, 10), 10.0), (date(2025, 1, 20), 20.0)],
                source="yfinance")

    assert ticker in [d["ticker"] for d in await _list(client)]


async def test_list_prices_filter_by_ticker(client, db_session):
    ticker_a = await _ticker(db_session, "A")
    ticker_b = await _ticker(db_session, "B")
    await _seed(db_session, ticker_a, [(date(2025, 2, 1), 100.0)])
    await _seed(db_session, ticker_b, [(date(2025, 2, 1), 200.0)])

    data = await _list(client, ticker=ticker_a)
    assert all(d["ticker"] == ticker_a for d in data)
    assert any(d["price"] == pytest.approx(100.0) for d in data)


@pytest.mark.parametrize("bounds, expected_dates", [
    ({"date_from": "2025-03-15"}, ["2025-06-01", "2025-03-15"]),
    ({"date_to": "2025-03-15"}, ["2025-03-15", "2025-01-01"]),
    ({"date_from": "2025-02-01", "date_to": "2025-05-01"}, ["2025-03-15"]),
])
async def test_list_prices_date_bounds_are_inclusive(client, db_session, bounds, expected_dates):
    ticker = await _ticker(db_session, "BOUNDS")
    await _seed(db_session, ticker, [
        (date(2025, 1, 1), 10.0), (date(2025, 3, 15), 20.0), (date(2025, 6, 1), 30.0),
    ])

    data = await _list(client, ticker=ticker, **bounds)
    assert [d["date"] for d in data] == expected_dates


async def test_list_prices_ordered_by_date_desc(client, db_session):
    ticker = await _ticker(db_session, "ORD")
    await _seed(db_session, ticker, [
        (date(2025, 7, 1), 1.0), (date(2025, 7, 15), 2.0), (date(2025, 7, 31), 3.0),
    ])

    dates = [d["date"] for d in await _list(client, ticker=ticker)]
    assert dates == sorted(dates, reverse=True)


async def test_list_prices_same_date_ordered_by_ticker(client, db_session):
    """Rows sharing a date come back by ticker, whatever order they were inserted in."""
    tickers = [await _ticker(db_session, f"TIE.{letter}") for letter in "ZMA"]
    for ticker in tickers:
        await _seed(db_session, ticker, [(date(2025, 9, 12), 5.0)])

    data = await _list(client, date_from="2025-09-12", date_to="2025-09-12")
    assert [d["ticker"] for d in data] == sorted(tickers)


async def test_list_prices_empty_returns_list(client, db_session):
    """Sanity check: endpoint returns 200 with empty list for unknown ticker."""
    assert await _list(client, ticker="COMPLETELY.UNKNOWN.TICKER.XYZ") == []


# ---------------------------------------------------------------------------
# POST /api/prices/ — upsert
# ---------------------------------------------------------------------------

async def test_upsert_price_creates_new(client, db_session):
    ticker = await _ticker(db_session, "NEW")

    data = await _upsert(client, ticker, date(2025, 8, 1), 150.0)
    assert data["ticker"] == ticker
    assert data["date"] == "2025-08-01"
    assert data["price"] == pytest.approx(150.0)
    assert data["source"] == "manual"
    assert "id" in data


async def test_upsert_price_updates_existing(client, db_session):
    """POSTing the same (ticker, date) twice should update the price."""
    ticker = await _ticker(db_session, "UPD")

    await _upsert(client, ticker, date(2025, 9, 1), 100.0)
    data = await _upsert(client, ticker, date(2025, 9, 1), 200.0)
    assert data["price"] == pytest.approx(200.0)


async def test_upsert_price_returns_full_object(client, db_session):
    """The response should include all fields of PriceOut."""
    ticker = await _ticker(db_session, "FULL")

    data = await _upsert(client, ticker, date(2025, 10, 1), 75.5, currency="USD", source="yfinance")
    assert {"id", "ticker", "date", "price", "currency", "source"} <= set(data.keys())
    assert data["currency"] == "USD"
    assert data["source"] == "yfinance"


# ---------------------------------------------------------------------------
# POST /api/prices/fetch — trigger via PgQueuer
# ---------------------------------------------------------------------------

async def test_trigger_price_fetch_returns_job_id(client):
    """POST /prices/fetch must return 200 with job_id without a live PgQueuer worker — it
    enqueues the same "refresh_prices_live" entrypoint as admin.py's /refresh-prices."""
    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[7])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        r = await client.post("/api/prices/fetch")
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)

    assert r.status_code == 200
    data = r.json()
    assert data["job_id"] == 7
    mock_queries.enqueue.assert_called_once_with("refresh_prices_live", payload=b"on_demand")
