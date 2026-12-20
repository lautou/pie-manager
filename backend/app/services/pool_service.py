# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pools (investment strategies) and their ticker assignments: the pools router's database work.

A ticker belongs to at most one pool per portfolio (`add_ticker_to_pool` enforces it). Pool
values and allocation live elsewhere (valuation_service, etf_holdings_service).
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models import DailyPoolSnapshot, MonthlyPoolSnapshot, Pool, PoolProduct


async def list_pools(db: AsyncSession, portfolio_id: int) -> list[tuple[Pool, int]]:
    """The portfolio's pools, each with its number of assigned tickers (0 for an empty pool)."""
    result = await db.execute(
        select(Pool, func.count(PoolProduct.ticker))
        .outerjoin(PoolProduct, PoolProduct.pool_id == Pool.id)
        .where(Pool.portfolio_id == portfolio_id)
        .group_by(Pool.id)
    )
    return [(pool, count) for pool, count in result.all()]


async def get_pool(db: AsyncSession, pool_id: int) -> Pool | None:
    return await db.get(Pool, pool_id)


def create_pool(db: AsyncSession, fields: dict[str, Any]) -> Pool:
    """Add a pool built from `fields` (the create request's values); the caller commits."""
    pool = Pool(**fields)
    db.add(pool)
    return pool


def update_pool(pool: Pool, changes: dict[str, Any]) -> None:
    """Apply only the fields the client actually sent."""
    for field, value in changes.items():
        setattr(pool, field, value)


async def delete_pool(db: AsyncSession, pool: Pool) -> None:
    """Deletes the pool with its ticker assignments and its per-pool snapshot rows (none of
    their foreign keys cascades). The portfolio-level daily/monthly snapshots keep their
    totals. Refusing while history exists would make every valued pool undeletable: the UI
    has no way to deactivate one instead."""
    for model in (PoolProduct, DailyPoolSnapshot, MonthlyPoolSnapshot):
        await db.execute(delete(model).where(model.pool_id == pool.id))
    await db.delete(pool)


async def list_pool_products(db: AsyncSession, pool_id: int) -> list[PoolProduct]:
    result = await db.execute(select(PoolProduct).where(PoolProduct.pool_id == pool_id))
    return list(result.scalars().all())


async def add_ticker_to_pool(db: AsyncSession, pool: Pool, ticker: str) -> PoolProduct:
    """Assign `ticker` to `pool`; 409 if it already belongs to a pool of the same portfolio."""
    any_pool = await db.execute(
        select(PoolProduct)
        .join(Pool, Pool.id == PoolProduct.pool_id)
        .where(PoolProduct.ticker == ticker, Pool.portfolio_id == pool.portfolio_id)
    )
    if any_pool.scalar_one_or_none():
        raise ApiError(
            409, "pool.ticker_taken",
            "Ticker '{ticker}' is already assigned to another pool in this portfolio", ticker=ticker,
        )
    pp = PoolProduct(pool_id=pool.id, ticker=ticker)
    db.add(pp)
    return pp


async def get_pool_product(db: AsyncSession, pool_id: int, ticker: str) -> PoolProduct | None:
    result = await db.execute(
        select(PoolProduct).where(PoolProduct.pool_id == pool_id, PoolProduct.ticker == ticker)
    )
    return result.scalar_one_or_none()


async def remove_pool_product(db: AsyncSession, pool_product: PoolProduct) -> None:
    await db.delete(pool_product)
