# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Pool valuation logic shared across dashboard, rebalancing, and snapshot services.

load_pool_values loads positions, prices and rates and values every active pool; the
dashboard (GET /), the rebalancing (POST /rebalancing) and compute_daily_snapshot all use it.
"""
from __future__ import annotations

from datetime import date
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Pool, Product
from app.services.cash_service import is_cash_ticker
from app.services.dashboard_service import get_holdings
from app.services.price_service import get_latest_prices, get_spot_rates, to_eur


def compute_pool_values(
    pools: list,
    tickers_by_pool: dict[int, list[str]],
    positions: dict[str, float],
    prices: dict[str, tuple[float, str]],
    spot_rates: dict[str, float],
    product_instrument_types: dict[str, str],
) -> dict[int, float]:
    """
    Compute {pool_id: value_eur} from pre-loaded price and position data.

    Rules:
    - Cash products (LIQUIDITE.*) are skipped (tracked separately via account cash wallets).
    - Or physique instrument type: price in asset_prices IS the total value of the
      asset (physical gold), not a per-unit price, counted only while the position is held
      (like price_service.position_value_eur): a sold-out position is worth nothing even
      though its last total-value price remains.
    - All other instrument types: value = qty * price_eur.
    - Tickers with no price data are skipped (contribute 0).

    Args:
        pools: List of Pool ORM objects (must have .id attribute).
        tickers_by_pool: {pool_id: [ticker, ...]} mapping.
        positions: {ticker: units_held} as positive numbers.
        prices: {ticker: (price, currency)} — latest prices, pre-loaded.
        spot_rates: {ticker: rate} for forex conversion (e.g. GBPEUR=X).
        product_instrument_types: {ticker: instrument_type} — e.g. "Or physique",
            "ETF", "Cash".

    Returns:
        {pool_id: total_eur_value}
    """
    pool_values: dict[int, float] = {}
    for pool in pools:
        pool_val = 0.0
        for ticker in tickers_by_pool.get(pool.id, []):
            if is_cash_ticker(ticker):
                continue  # Liquidity tracked separately via account cash wallets
            instrument_type = product_instrument_types.get(ticker, "")
            price_tuple = prices.get(ticker)
            if price_tuple is None:
                continue
            price, price_currency = price_tuple
            price_eur = to_eur(price, price_currency, spot_rates)
            qty = positions.get(ticker, 0.0)
            if instrument_type == "Or physique":
                # Price stores the TOTAL value of the physical asset (not per unit)
                if qty > 0:
                    pool_val += price_eur
            else:
                pool_val += qty * price_eur
        pool_values[pool.id] = pool_val
    return pool_values


async def load_pool_values(
    db: AsyncSession, portfolio_id: int, as_of: Optional[date] = None,
) -> tuple[list[Pool], dict[int, float]]:
    """The portfolio's active pools and {pool_id: value_eur}, valued today (latest prices and
    rates) or at `as_of` (positions, prices and rates at or before that date). The single
    pipeline behind the dashboard, the rebalancing and the daily snapshots."""
    result = await db.execute(
        select(Pool)
        .where(Pool.portfolio_id == portfolio_id, Pool.is_active == True)  # noqa: E712
        .options(selectinload(Pool.products))
    )
    pools = list(result.scalars().all())
    if not pools:
        return [], {}

    tickers_by_pool = {pool.id: [pp.ticker for pp in pool.products] for pool in pools}
    all_tickers = {t for tickers in tickers_by_pool.values() for t in tickers}
    itype_result = await db.execute(
        select(Product.ticker, Product.instrument_type).where(Product.ticker.in_(all_tickers))
    )
    instrument_types = {row.ticker: row.instrument_type for row in itype_result.all()}

    positions = await get_holdings(db, portfolio_id, as_of=as_of)
    prices = await get_latest_prices(db, {t for t in all_tickers if not is_cash_ticker(t)}, as_of)
    spot_rates = await get_spot_rates(db, as_of)
    return pools, compute_pool_values(pools, tickers_by_pool, positions, prices, spot_rates, instrument_types)
