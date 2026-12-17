# SPDX-License-Identifier: AGPL-3.0-or-later
"""Shared setup for the /api/snapshots integration tests (test_snapshots_*.py)."""
from datetime import date

from tests.factories import add_broker_account, add_daily_snapshot, add_pool, add_portfolio, ensure_product


async def snapshot_setup(db) -> tuple[int, int, str, int]:
    """
    Insert a minimal Portfolio + Account + Product + Pool ("Asie", holding the product).
    Returns (portfolio_id, account_id, ticker, pool_id).
    """
    portfolio = await add_portfolio(db, f"SnapRoute-{id(db)}")
    account = await add_broker_account(db, portfolio.id)
    ticker = f"SR.{portfolio.id}"
    await ensure_product(db, ticker, "TestETF")
    pool = await add_pool(db, portfolio.id, "Asie", tickers=[ticker])
    return portfolio.id, account.id, ticker, pool.id


async def add_daily(db, portfolio_id: int, pool_id: int, snap_date: date,
                    total: float, off: float = 0, def_: float = 0, pool_val: float = 0,
                    cash: float | None = None):
    """A daily snapshot, with one pool snapshot for `pool_id` when `pool_val` is positive."""
    return await add_daily_snapshot(db, portfolio_id, snap_date, total, off, def_, cash,
                                    {pool_id: pool_val} if pool_val > 0 else None)
