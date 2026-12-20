# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for /api/pools — CRUD and pool-product association.

Uses the `client` fixture from conftest.py (test DB injected).
"""

from datetime import date

import pytest
from sqlalchemy import select

from app.models import DailyPoolSnapshot, DailySnapshot, MonthlyPoolSnapshot
from tests.factories import add_daily_snapshot, add_monthly_snapshot
from tests.helpers import create_portfolio, create_pool, create_product

_create_portfolio = create_portfolio
_create_pool = create_pool
_create_product = create_product


# ---------------------------------------------------------------------------
# List pools
# ---------------------------------------------------------------------------

async def test_list_pools_empty(client, db_session):
    uid = await _create_portfolio(client, f"PoolTest-{id(db_session)}")
    r = await client.get("/api/pools/", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert r.json() == []


# ---------------------------------------------------------------------------
# Create pool
# ---------------------------------------------------------------------------

async def test_create_pool(client, db_session):
    uid = await _create_portfolio(client, f"PoolCreate-{id(db_session)}")
    r = await client.post("/api/pools/", json={
        "portfolio_id": uid, "name": "Asie", "strategy": "Offensive",
        "target_pct": 0.25, "is_active": True,
    })
    assert r.status_code == 201
    assert r.json()["name"] == "Asie"
    assert r.json()["strategy"] == "Offensive"
    assert r.json()["target_pct"] == pytest.approx(0.25)


async def test_list_pools_returns_created(client, db_session):
    uid = await _create_portfolio(client, f"PoolList-{id(db_session)}")
    await _create_pool(client, uid, "Or", "Defensive")
    r = await client.get("/api/pools/", params={"portfolio_id": uid})
    assert len(r.json()) == 1
    assert r.json()[0]["name"] == "Or"
    assert r.json()[0]["product_count"] == 0


async def test_list_pools_counts_each_pool_products(client, db_session):
    uid = await _create_portfolio(client, f"PoolCount-{id(db_session)}")
    full = await _create_pool(client, uid, "Full", "Offensive")
    await _create_pool(client, uid, "Empty", "Defensive")
    for suffix in ("A", "B"):
        ticker = f"CNT{suffix}.{id(db_session)}"
        await _create_product(client, ticker)
        await client.post(f"/api/pools/{full['id']}/products", json={"ticker": ticker})
    r = await client.get("/api/pools/", params={"portfolio_id": uid})
    assert {p["name"]: p["product_count"] for p in r.json()} == {"Full": 2, "Empty": 0}


# ---------------------------------------------------------------------------
# Update pool
# ---------------------------------------------------------------------------

async def test_update_pool(client, db_session):
    uid = await _create_portfolio(client, f"PoolUpd-{id(db_session)}")
    pool = await _create_pool(client, uid, "Yen")
    r = await client.put(f"/api/pools/{pool['id']}", json={"name": "Yen-2", "target_pct": 0.30})
    assert r.status_code == 200
    assert r.json()["name"] == "Yen-2"
    assert r.json()["target_pct"] == pytest.approx(0.30)


async def test_update_pool_not_found(client):
    r = await client.put("/api/pools/99999", json={"name": "X"})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# Delete pool
# ---------------------------------------------------------------------------

async def test_delete_pool(client, db_session):
    uid = await _create_portfolio(client, f"PoolDel-{id(db_session)}")
    pool = await _create_pool(client, uid, "ToDelete")
    r = await client.delete(f"/api/pools/{pool['id']}")
    assert r.status_code == 204
    assert (await client.get("/api/pools/", params={"portfolio_id": uid})).json() == []


async def test_delete_pool_with_tickers_and_history(client, db_session):
    """A pool holding tickers and per-pool snapshot rows (daily and monthly) is deleted with
    them; the portfolio-level snapshots stay. It used to fail on the foreign keys (500)."""
    uid = await _create_portfolio(client, f"PoolDelFull-{id(db_session)}")
    pool = await _create_pool(client, uid, "Valued")
    kept = await _create_pool(client, uid, "Kept", "Defensive")
    ticker = f"DELP.{id(db_session)}"
    await _create_product(client, ticker)
    await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker})
    daily = await add_daily_snapshot(
        db_session, uid, date(2025, 3, 3), 300.0, pool_values={pool["id"]: 200.0, kept["id"]: 100.0},
    )
    monthly = await add_monthly_snapshot(db_session, uid, date(2025, 2, 28), 300.0)
    db_session.add(MonthlyPoolSnapshot(monthly_snapshot_id=monthly.id, pool_id=pool["id"], value_eur=200.0))
    await db_session.flush()

    r = await client.delete(f"/api/pools/{pool['id']}")

    assert r.status_code == 204
    assert [p["name"] for p in (await client.get("/api/pools/", params={"portfolio_id": uid})).json()] == ["Kept"]
    remaining = (await db_session.execute(
        select(DailyPoolSnapshot.pool_id).where(DailyPoolSnapshot.daily_snapshot_id == daily.id)
    )).scalars().all()
    assert remaining == [kept["id"]]
    assert (await db_session.execute(
        select(MonthlyPoolSnapshot).where(MonthlyPoolSnapshot.monthly_snapshot_id == monthly.id)
    )).first() is None
    assert await db_session.get(DailySnapshot, daily.id) is not None


async def test_delete_pool_not_found(client):
    r = await client.delete("/api/pools/99999")
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# Pool products — list
# ---------------------------------------------------------------------------

async def test_list_pool_products_empty(client, db_session):
    uid = await _create_portfolio(client, f"PP-Empty-{id(db_session)}")
    pool = await _create_pool(client, uid)
    r = await client.get(f"/api/pools/{pool['id']}/products")
    assert r.status_code == 200
    assert r.json() == []


# ---------------------------------------------------------------------------
# Pool products — add
# ---------------------------------------------------------------------------

async def test_add_product_to_pool(client, db_session):
    uid = await _create_portfolio(client, f"PP-Add-{id(db_session)}")
    ticker = f"TEST.P.{id(db_session)}"
    pool = await _create_pool(client, uid)
    await _create_product(client, ticker)
    r = await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker})
    assert r.status_code == 201
    products = (await client.get(f"/api/pools/{pool['id']}/products")).json()
    assert any(p["ticker"] == ticker for p in products)


async def test_add_product_pool_not_found(client):
    r = await client.post("/api/pools/99999/products", json={"ticker": "X.PA"})
    assert r.status_code == 404


async def test_add_duplicate_product_rejected(client, db_session):
    uid = await _create_portfolio(client, f"PP-Dup-{id(db_session)}")
    ticker = f"DUP.P.{id(db_session)}"
    pool = await _create_pool(client, uid)
    await _create_product(client, ticker)
    await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker})
    r = await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker})
    assert r.status_code == 409


# ---------------------------------------------------------------------------
# Pool products — remove
# ---------------------------------------------------------------------------

async def test_remove_product_from_pool(client, db_session):
    uid = await _create_portfolio(client, f"PP-Rem-{id(db_session)}")
    ticker = f"REM.P.{id(db_session)}"
    pool = await _create_pool(client, uid)
    await _create_product(client, ticker)
    await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker})
    r = await client.delete(f"/api/pools/{pool['id']}/products/{ticker}")
    assert r.status_code == 204
    assert (await client.get(f"/api/pools/{pool['id']}/products")).json() == []


async def test_remove_product_not_found(client, db_session):
    uid = await _create_portfolio(client, f"PP-RemNF-{id(db_session)}")
    pool = await _create_pool(client, uid)
    r = await client.delete(f"/api/pools/{pool['id']}/products/MISSING.PA")
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# Business rule: one ticker → at most one pool per portfolio
# ---------------------------------------------------------------------------

async def test_ticker_cannot_belong_to_two_pools(client, db_session):
    """Assigning the same ticker to a second pool in the same portfolio must return 409."""
    uid = await _create_portfolio(client, f"PP-OnePool-{id(db_session)}")
    ticker = f"EXCL.{id(db_session)}"
    pool_a = await _create_pool(client, uid, "PoolA")
    pool_b = await _create_pool(client, uid, "PoolB")
    await _create_product(client, ticker)

    r1 = await client.post(f"/api/pools/{pool_a['id']}/products", json={"ticker": ticker})
    assert r1.status_code == 201

    r2 = await client.post(f"/api/pools/{pool_b['id']}/products", json={"ticker": ticker})
    assert r2.status_code == 409
    assert r2.json()["detail"]["code"] == "pool.ticker_taken"


async def test_ticker_can_belong_to_different_portfolios(client, db_session):
    """The same ticker CAN appear in pools of different portfolios."""
    uid_a = await _create_portfolio(client, f"PP-MultiA-{id(db_session)}")
    uid_b = await _create_portfolio(client, f"PP-MultiB-{id(db_session)}")
    ticker = f"SHARED.{id(db_session)}"
    pool_a = await _create_pool(client, uid_a, "PA")
    pool_b = await _create_pool(client, uid_b, "PB")
    await _create_product(client, ticker)

    r1 = await client.post(f"/api/pools/{pool_a['id']}/products", json={"ticker": ticker})
    assert r1.status_code == 201

    r2 = await client.post(f"/api/pools/{pool_b['id']}/products", json={"ticker": ticker})
    assert r2.status_code == 201


# ---------------------------------------------------------------------------
# list_pool_products returns the added items
# ---------------------------------------------------------------------------

async def test_list_pool_products_returns_added_product(client, db_session):
    """GET /{pool_id}/products returns the products after add."""
    uid = await _create_portfolio(client, f"PP-List-{id(db_session)}")
    ticker1 = f"AA.P.{id(db_session)}"
    ticker2 = f"BB.P.{id(db_session)}"
    pool = await _create_pool(client, uid)
    await _create_product(client, ticker1)
    await _create_product(client, ticker2)

    await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker1})
    await client.post(f"/api/pools/{pool['id']}/products", json={"ticker": ticker2})

    r = await client.get(f"/api/pools/{pool['id']}/products")
    assert r.status_code == 200
    tickers = [p["ticker"] for p in r.json()]
    assert ticker1 in tickers
    assert ticker2 in tickers


async def test_update_pool_strategy_and_active(client, db_session):
    """Update strategy and is_active fields."""
    uid = await _create_portfolio(client, f"PoolUpd2-{id(db_session)}")
    pool = await _create_pool(client, uid, "Energy", "Offensive")

    r = await client.put(f"/api/pools/{pool['id']}", json={
        "strategy": "Defensive", "is_active": False
    })
    assert r.status_code == 200
    data = r.json()
    assert data["strategy"] == "Defensive"
    assert data["is_active"] is False


async def test_create_pool_inactive(client, db_session):
    """Create a pool with is_active=False."""
    uid = await _create_portfolio(client, f"PoolInactive-{id(db_session)}")
    r = await client.post("/api/pools/", json={
        "portfolio_id": uid,
        "name": "LegacyPool",
        "strategy": "Defensive",
        "target_pct": 0.10,
        "is_active": False,
    })
    assert r.status_code == 201
    assert r.json()["is_active"] is False


# ---------------------------------------------------------------------------
# GET /api/pools/{pool_id}/allocation
# ---------------------------------------------------------------------------

async def test_pool_allocation_404_for_missing_pool(client, db_session):
    uid = await _create_portfolio(client, f"AllocMissing-{id(db_session)}")
    r = await client.get("/api/pools/9999999/allocation", params={"portfolio_id": uid})
    assert r.status_code == 404


async def test_pool_allocation_empty_pool(client, db_session):
    uid = await _create_portfolio(client, f"AllocEmpty-{id(db_session)}")
    pool = await _create_pool(client, uid, "Energie", "Offensive")
    r = await client.get(f"/api/pools/{pool['id']}/allocation", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert body["total_eur"] == pytest.approx(0.0)
    assert body["by_company"] == []
    assert body["by_sector"] == []


async def test_pool_allocation_merges_direct_and_etf_exposure(client, db_session):
    """End-to-end: create the pool + held positions via HTTP, hit the real endpoint."""
    from datetime import date
    from app.models.broker import Broker
    from app.models.transaction import Transaction
    from app.models.price import AssetPrice
    from app.models.portfolio_account import PortfolioAccount
    from app.models.pool import PoolProduct
    from app.services.etf_holdings_service import replace_etf_holdings

    uid = await _create_portfolio(client, f"AllocMerge-{id(db_session)}")
    pool = await _create_pool(client, uid, "Energie", "Offensive")

    account = Broker(name=f"Broker-{id(db_session)}", currency="EUR")
    db_session.add(account)
    await db_session.flush()
    db_session.add(PortfolioAccount(portfolio_id=uid, broker_id=account.id))
    await db_session.flush()

    stn = f"EXB4.{id(db_session)}"
    tte = f"STKB.{id(db_session)}"
    await _create_product(client, stn, name="EXB4.PA-like", instrument_type="ETF")
    await _create_product(client, tte, name="Sample Energy SE", instrument_type="Action")
    db_session.add(PoolProduct(pool_id=pool["id"], ticker=stn))
    db_session.add(PoolProduct(pool_id=pool["id"], ticker=tte))
    await db_session.flush()

    db_session.add(Transaction(
        portfolio_id=uid, account_id=account.id, date=date(2025, 1, 1), type="Actif",
        ticker=stn, currency="EUR", exchange_rate=1.0,
        quantity=-10.0, unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    db_session.add(Transaction(
        portfolio_id=uid, account_id=account.id, date=date(2025, 1, 1), type="Actif",
        ticker=tte, currency="EUR", exchange_rate=1.0,
        quantity=-5.0, unit_price=60.0, unit_price_eur=60.0,
        total_amount=-300.0, total_amount_eur=-300.0,
    ))
    db_session.add(AssetPrice(ticker=stn, date=date(2025, 1, 1), price=50.0, currency="EUR", source="test"))
    db_session.add(AssetPrice(ticker=tte, date=date(2025, 1, 1), price=60.0, currency="EUR", source="test"))
    await db_session.flush()

    await replace_etf_holdings(db_session, stn, [
        {"ticker": tte, "name": "Sample Energy SE", "weight_pct": 0.1863},
    ])
    await replace_etf_holdings(db_session, tte, [
        {"ticker": tte, "name": "Sample Energy SE", "weight_pct": 1.0},
    ])
    await db_session.flush()

    r = await client.get(f"/api/pools/{pool['id']}/allocation", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert body["total_eur"] == pytest.approx(800.0)
    entry = next(e for e in body["by_company"] if e["key"] == tte)
    # 500 * 0.1863 (via EXB4) + 300 * 1.0 (direct) = 393.15
    assert entry["value_eur"] == pytest.approx(393.15, abs=0.01)
