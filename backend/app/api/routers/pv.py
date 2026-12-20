# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Capital Gains (Plus-Values) endpoint.

GET /api/pv/?portfolio_id=X[&account_id=Y]

Returns the full CUMP-based capital gains report for a portfolio, with
current market values and unrealized PV filled in from the latest prices.
"""
from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.services.pv_service import build_capital_gains_report

router = APIRouter(tags=["pv"])


# ── Pydantic response schemas ─────────────────────────────────────────────────

class CapitalGainsEventOut(BaseModel):
    date: date
    ticker: str
    product_name: str
    qty_sold: float
    cump_at_sell: float
    sell_price_eur: float
    realized_pv: float
    account_id: int


class TickerCapitalGainsOut(BaseModel):
    ticker: str
    product_name: str
    cump: float
    qty_held: float
    cost_basis_eur: float
    current_value_eur: float
    unrealized_pv: float
    realized_pv_total: float
    events: list[CapitalGainsEventOut]


class PortfolioCapitalGainsOut(BaseModel):
    portfolio_id: int
    tickers: list[TickerCapitalGainsOut]
    total_unrealized_pv: float
    total_realized_pv: float
    total_pv: float


# ── Endpoint ──────────────────────────────────────────────────────────────────

@router.get("/", response_model=PortfolioCapitalGainsOut)
async def get_capital_gains(
    portfolio_id: int = Query(..., description="Portfolio ID"),
    account_id: Optional[int] = Query(None, description="Filter by account (optional)"),
    db: AsyncSession = Depends(get_db),
):
    """CUMP-based capital gains for the portfolio: realized PV from the full history, open
    positions valued at the latest price. Or physique products (OR.PHYSIQUE, SICAV…) are excluded."""
    return await build_capital_gains_report(db, portfolio_id, account_id)
