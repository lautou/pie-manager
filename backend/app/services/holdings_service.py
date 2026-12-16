# SPDX-License-Identifier: AGPL-3.0-or-later
"""Priced holdings of a portfolio, today or as they were on a past date (Positions page)."""
from __future__ import annotations

from datetime import date
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Pool, PoolProduct, Product
from app.services.dashboard_service import get_holdings
from app.services.price_service import get_latest_price_rows, get_spot_rates, position_value_eur, to_eur


async def get_ticker_to_pool_map(db: AsyncSession, portfolio_id: int) -> dict[str, Pool]:
    """Maps each ticker to its active Pool for this portfolio, via the Pool/PoolProduct join."""
    pools_result = await db.execute(
        select(Pool).where(Pool.portfolio_id == portfolio_id, Pool.is_active == True)  # noqa: E712
    )
    pools = {p.id: p for p in pools_result.scalars().all()}
    pp_result = await db.execute(
        select(PoolProduct).where(PoolProduct.pool_id.in_(pools.keys()))
    )
    ticker_to_pool: dict[str, Pool] = {}
    for pp in pp_result.scalars().all():
        ticker_to_pool[pp.ticker] = pools[pp.pool_id]
    return ticker_to_pool


async def list_priced_holdings(
    db: AsyncSession, portfolio_id: int, as_of: Optional[date] = None,
) -> list[dict[str, Any]]:
    """Every held position with its latest known price (at or before as_of), its EUR value and
    its pool, sorted by product name.

    Held quantities, forex adjustment included, come from dashboard_service.get_holdings. A
    past date (as_of) leaves out positions worth nothing then (no price yet, or a sold-out
    gold position); the live list keeps them so a missing price stays visible."""
    holdings = await get_holdings(db, portfolio_id, as_of=as_of)
    if not holdings:
        return []

    tickers = list(holdings.keys())
    price_meta = await get_latest_price_rows(db, tickers, as_of=as_of)
    spot_rates = await get_spot_rates(db, as_of=as_of)
    ticker_to_pool = await get_ticker_to_pool_map(db, portfolio_id)
    products = {
        p.ticker: p
        for p in (await db.execute(select(Product).where(Product.ticker.in_(tickers)))).scalars().all()
    }

    result = []
    for ticker, qty in holdings.items():
        pm = price_meta.get(ticker)
        pool = ticker_to_pool.get(ticker)
        prod = products.get(ticker)
        native_price = pm.price if pm else 0.0
        price_currency = pm.currency if pm else "EUR"
        category = prod.category if prod else ""
        instrument_type = prod.instrument_type if prod else ""
        value_eur = position_value_eur(qty, to_eur(native_price, price_currency, spot_rates), instrument_type)
        if as_of is not None and value_eur <= 0:
            continue
        result.append({
            "ticker": ticker,
            "product_name": prod.name if prod else ticker,
            "category": category or None,
            "instrument_type": instrument_type or None,
            "pool_id": pool.id if pool else None,
            "pool_name": pool.name if pool else None,
            "quantity": round(qty, 6),
            "last_price": round(native_price, 4),
            "last_price_date": pm.date if pm else None,
            "last_price_source": pm.source if pm else "unknown",
            "value_eur": value_eur,
            "currency": price_currency,
        })

    result.sort(key=lambda h: h["product_name"].lower())
    return result
