# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel
from typing import Optional
from datetime import date, datetime

from app.core.errors import api_error
from app.core.database import get_db
from app.services.holdings_service import list_priced_holdings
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


@router.get("/holdings", response_model=list[HoldingOut])
async def get_holdings(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Returns all non-zero holdings for the portfolio with latest known price."""
    return await list_priced_holdings(db, portfolio_id)


@router.get("/holdings/{ticker}/composition", response_model=EtfCompositionOut)
async def get_ticker_composition(ticker: str, db: AsyncSession = Depends(get_db)):
    """Top-10 holdings + sector weightings for one ticker — see the "click a ticker" modal."""
    composition = await get_composition(db, ticker)
    if composition is None:
        raise api_error(404, "product.not_found", "Product not found")
    return composition


@router.get("/holdings/history", response_model=list[HoldingOut])
async def get_holdings_at_date(
    portfolio_id: int = Query(...),
    snap_date: date = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Returns portfolio holdings as they were on snap_date, using prices <= snap_date."""
    return await list_priced_holdings(db, portfolio_id, as_of=snap_date)
