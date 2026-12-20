# SPDX-License-Identifier: AGPL-3.0-or-later
"""Portfolio queries and writes (the portfolios router's database work, issue-free CRUD plus
the hand-ordered delete of everything a portfolio owns)."""
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models.portfolio import Portfolio


async def get_all_portfolios(db: AsyncSession) -> list[Portfolio]:
    result = await db.execute(select(Portfolio).order_by(Portfolio.name))
    return list(result.scalars().all())


async def list_portfolios(db: AsyncSession) -> list[Portfolio]:
    """Every portfolio, oldest first (the portfolio selection page's order)."""
    result = await db.execute(select(Portfolio).order_by(Portfolio.created_at))
    return list(result.scalars().all())


async def get_portfolio_by_id(db: AsyncSession, portfolio_id: int) -> Portfolio | None:
    return await db.get(Portfolio, portfolio_id)


async def get_portfolio_by_name(db: AsyncSession, name: str) -> Portfolio | None:
    result = await db.execute(select(Portfolio).where(Portfolio.name == name))
    return result.scalar_one_or_none()


async def create_portfolio(db: AsyncSession, name: str) -> Portfolio:
    """Add a portfolio named `name` (already stripped by the caller); 409 if the name is taken."""
    if await get_portfolio_by_name(db, name):
        raise ApiError(409, "portfolio.name_exists", "A portfolio with that name already exists")
    portfolio = Portfolio(name=name)
    db.add(portfolio)
    await db.flush()
    return portfolio


async def rename_portfolio(db: AsyncSession, portfolio: Portfolio, name: str) -> None:
    """Rename `portfolio` to `name` (already stripped); 409 if another portfolio uses it."""
    conflict = await db.execute(
        select(Portfolio).where(Portfolio.name == name, Portfolio.id != portfolio.id)
    )
    if conflict.scalar_one_or_none():
        raise ApiError(409, "portfolio.name_in_use", "That name is already in use")
    portfolio.name = name


async def delete_portfolio(db: AsyncSession, portfolio: Portfolio) -> None:
    """Delete `portfolio` and everything it owns, in foreign-key order. Only portfolio_accounts
    and fiscal_carry_forward cascade at the database level; every other portfolio_id FK is
    deleted here explicitly."""
    params = {"uid": portfolio.id}
    await db.execute(text(
        "DELETE FROM daily_snapshots WHERE portfolio_id = :uid"
    ), params)  # cascade → daily_pool_snapshots
    await db.execute(text("DELETE FROM monthly_snapshots WHERE portfolio_id = :uid"), params)
    await db.execute(text("DELETE FROM transactions WHERE portfolio_id = :uid"), params)
    # pool_products reference pools → delete pool_products first
    await db.execute(text(
        "DELETE FROM pool_products WHERE pool_id IN (SELECT id FROM pools WHERE portfolio_id = :uid)"
    ), params)
    await db.execute(text("DELETE FROM pools WHERE portfolio_id = :uid"), params)
    # portfolio_accounts and fiscal_carry_forward go with it (ON DELETE CASCADE)
    await db.delete(portfolio)
