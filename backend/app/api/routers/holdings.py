# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from typing import Optional
from datetime import date, datetime

from app.core.database import get_db
from app.models import Pool, PoolProduct, Product
from app.services.price_service import to_eur, position_value_eur, get_latest_price_rows, get_spot_rates
from app.services.dashboard_service import get_holdings as get_portfolio_holdings
from app.services.etf_holdings_service import get_composition

router = APIRouter(tags=["dashboard"])


class EtfHoldingOut(BaseModel):
    ticker: str
    name: str
    weight_pct: float


class SectorWeightingOut(BaseModel):
    sector: str
    weight_pct: float


class EtfCompositionOut(BaseModel):
    ticker: str
    name: str
    top_holdings: list[EtfHoldingOut]
    top_holdings_coverage_pct: float
    sector_weightings: list[SectorWeightingOut]
    bond_duration: Optional[float] = None
    bond_maturity: Optional[float] = None
    holdings_updated_at: Optional[datetime] = None


class HoldingOut(BaseModel):
    ticker: str
    product_name: str
    category: Optional[str]
    instrument_type: Optional[str] = None
    pool_id: Optional[int]
    pool_name: Optional[str]
    quantity: float
    last_price: float
    last_price_date: Optional[date]
    last_price_source: str
    value_eur: float
    currency: str


async def _get_ticker_to_pool_map(db: AsyncSession, portfolio_id: int) -> dict[str, Pool]:
    """Maps each held ticker to its active Pool for this portfolio, via the Pool/PoolProduct
    join — shared by get_holdings and get_holdings_at_date, which each need the same lookup
    to attach pool_id/pool_name to a holding."""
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


@router.get("/holdings", response_model=list[HoldingOut])
async def get_holdings(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Returns all non-zero holdings for the portfolio with latest known price."""
    holdings = await get_portfolio_holdings(db, portfolio_id)
    if not holdings:
        return []

    tickers = list(holdings.keys())

    price_meta = await get_latest_price_rows(db, tickers)
    spot_rates = await get_spot_rates(db)

    # Pool membership
    ticker_to_pool = await _get_ticker_to_pool_map(db, portfolio_id)

    # Product names
    products_result = await db.execute(
        select(Product).where(Product.ticker.in_(tickers))
    )
    product_names: dict[str, Product] = {p.ticker: p for p in products_result.scalars().all()}

    result = []
    for ticker, qty in holdings.items():
        pm = price_meta.get(ticker)
        pool = ticker_to_pool.get(ticker)
        prod = product_names.get(ticker)
        native_price = pm.price if pm else 0.0
        price_currency = pm.currency if pm else "EUR"
        price_eur_unit = to_eur(native_price, price_currency, spot_rates)
        category = prod.category if prod else ""
        instrument_type = prod.instrument_type if prod else ""
        value_eur = position_value_eur(qty, price_eur_unit, instrument_type)
        result.append(HoldingOut(
            ticker=ticker,
            product_name=prod.name if prod else ticker,
            category=category or None,
            instrument_type=instrument_type or None,
            pool_id=pool.id if pool else None,
            pool_name=pool.name if pool else None,
            quantity=round(qty, 6),
            last_price=round(native_price, 4),
            last_price_date=pm.date if pm else None,
            last_price_source=pm.source if pm else "unknown",
            value_eur=value_eur,
            currency=price_currency,
        ))

    result.sort(key=lambda x: x.product_name.lower())
    return result


@router.get("/holdings/{ticker}/composition", response_model=EtfCompositionOut)
async def get_ticker_composition(ticker: str, db: AsyncSession = Depends(get_db)):
    """Top-10 holdings + sector weightings for one ticker — see the "click a ticker" modal."""
    composition = await get_composition(db, ticker)
    if composition is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return composition


@router.get("/holdings/history", response_model=list[HoldingOut])
async def get_holdings_at_date(
    portfolio_id: int = Query(...),
    snap_date: date = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Returns portfolio holdings as they were on snap_date, using prices <= snap_date.

    Held quantities (including the forex-fee adjustment — see
    price_service.get_forex_position_adjustments) are delegated to dashboard_service.get_holdings,
    the same as the live /holdings endpoint, rather than re-summing transactions here."""
    holdings = await get_portfolio_holdings(db, portfolio_id, as_of=snap_date)

    if not holdings:
        return []

    tickers = list(holdings.keys())

    # Prices at or before snap_date (latest known for each ticker)
    price_meta = await get_latest_price_rows(db, tickers, as_of=snap_date)

    # FX rates at or before snap_date for currency conversion
    snap_spot_rates = await get_spot_rates(db, as_of=snap_date)

    # Pools & products
    ticker_to_pool = await _get_ticker_to_pool_map(db, portfolio_id)

    products_result = await db.execute(
        select(Product).where(Product.ticker.in_(tickers))
    )
    product_map: dict[str, Product] = {p.ticker: p for p in products_result.scalars().all()}

    result = []
    for ticker, held in holdings.items():
        prod = product_map.get(ticker)
        category = prod.category if prod else ""
        instrument_type = prod.instrument_type if prod else ""
        pm = price_meta.get(ticker)
        native_price = pm.price if pm else 0.0
        price_currency = pm.currency if pm else "EUR"
        price_eur = to_eur(native_price, price_currency, snap_spot_rates)
        pool = ticker_to_pool.get(ticker)

        value_eur = position_value_eur(held, price_eur, instrument_type)
        if value_eur <= 0:
            continue

        result.append(HoldingOut(
            ticker=ticker,
            product_name=prod.name if prod else ticker,
            category=category or None,
            instrument_type=instrument_type or None,
            pool_id=pool.id if pool else None,
            pool_name=pool.name if pool else None,
            quantity=round(held, 6),
            last_price=round(native_price, 4),
            last_price_date=pm.date if pm else None,
            last_price_source=pm.source if pm else "unknown",
            value_eur=value_eur,
            currency=price_currency,
        ))

    result.sort(key=lambda x: x.product_name.lower())
    return result
