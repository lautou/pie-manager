# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit tests for services/pool_service.py (the pools router's database work)."""
import pytest

from app.core.errors import ApiError
from app.models import Portfolio, Product
from app.services import pool_service


async def _portfolio(db_session, name: str) -> Portfolio:
    portfolio = Portfolio(name=name)
    db_session.add(portfolio)
    await db_session.flush()
    return portfolio


async def _products(db_session, *tickers: str) -> None:
    db_session.add_all(Product(ticker=t, name=t, category="Actif") for t in tickers)
    await db_session.flush()


def _pool_fields(portfolio_id: int, name: str) -> dict:
    return {"portfolio_id": portfolio_id, "name": name, "strategy": "Offensive", "target_pct": 0.5}


@pytest.mark.asyncio
async def test_create_get_update_delete_pool(db_session):
    p = await _portfolio(db_session, "PoolSvc-CRUD")
    pool = pool_service.create_pool(db_session, _pool_fields(p.id, "Core"))
    await db_session.flush()

    assert await pool_service.get_pool(db_session, pool.id) is pool
    assert await pool_service.list_pools(db_session, p.id) == [(pool, 0)]

    pool_service.update_pool(pool, {"target_pct": 0.3})
    assert pool.target_pct == 0.3
    assert pool.name == "Core"

    await pool_service.delete_pool(db_session, pool)
    await db_session.flush()
    assert await pool_service.get_pool(db_session, pool.id) is None


@pytest.mark.asyncio
async def test_list_pools_scoped_to_portfolio(db_session):
    a = await _portfolio(db_session, "PoolSvc-A")
    b = await _portfolio(db_session, "PoolSvc-B")
    pool_service.create_pool(db_session, _pool_fields(a.id, "A-pool"))
    await db_session.flush()
    assert await pool_service.list_pools(db_session, b.id) == []


@pytest.mark.asyncio
async def test_ticker_assignment_lifecycle(db_session):
    p = await _portfolio(db_session, "PoolSvc-Tickers")
    await _products(db_session, "AAA")
    first = pool_service.create_pool(db_session, _pool_fields(p.id, "First"))
    second = pool_service.create_pool(db_session, _pool_fields(p.id, "Second"))
    await db_session.flush()

    pp = await pool_service.add_ticker_to_pool(db_session, first, "AAA")
    await db_session.flush()
    assert (pp.pool_id, pp.ticker) == (first.id, "AAA")
    assert [x.ticker for x in await pool_service.list_pool_products(db_session, first.id)] == ["AAA"]

    with pytest.raises(ApiError) as exc:
        await pool_service.add_ticker_to_pool(db_session, second, "AAA")
    assert exc.value.status_code == 409
    assert exc.value.detail["code"] == "pool.ticker_taken"
    assert exc.value.detail["params"] == {"ticker": "AAA"}

    assert await pool_service.get_pool_product(db_session, second.id, "AAA") is None
    found = await pool_service.get_pool_product(db_session, first.id, "AAA")
    assert found is pp
    rows = await pool_service.list_pools(db_session, p.id)
    assert sorted(rows, key=lambda row: row[0].name) == [(first, 1), (second, 0)]
    await pool_service.remove_pool_product(db_session, found)
    await db_session.flush()
    assert await pool_service.list_pool_products(db_session, first.id) == []


@pytest.mark.asyncio
async def test_same_ticker_allowed_in_another_portfolio(db_session):
    a = await _portfolio(db_session, "PoolSvc-OtherA")
    b = await _portfolio(db_session, "PoolSvc-OtherB")
    await _products(db_session, "BBB")
    pool_a = pool_service.create_pool(db_session, _pool_fields(a.id, "A"))
    pool_b = pool_service.create_pool(db_session, _pool_fields(b.id, "B"))
    await db_session.flush()
    await pool_service.add_ticker_to_pool(db_session, pool_a, "BBB")
    await db_session.flush()
    pp = await pool_service.add_ticker_to_pool(db_session, pool_b, "BBB")
    assert pp.pool_id == pool_b.id
