# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel
from typing import Optional
from datetime import date

from app.core.database import get_db
from app.services.dashboard_summary_service import build_dashboard

router = APIRouter(tags=["dashboard"])


class PoolDashboard(BaseModel):
    id: int
    name: str
    strategy: str
    target_pct: float
    current_value_eur: float
    current_pct: float
    gap_pct: float
    color: Optional[str] = None


class CashByCurrency(BaseModel):
    currency: str
    balance: float
    balance_eur: float


class DashboardOut(BaseModel):
    total_eur: float
    invested_eur: float
    offensive_eur: float
    defensive_eur: float
    pools: list[PoolDashboard]
    liquidity_eur: float
    # liquidity_eur's detail, one entry per currency held in cash (issue #186)
    cash_by_currency: list[CashByCurrency] = []
    last_updated: Optional[date]


@router.get("/", response_model=DashboardOut)
async def get_dashboard(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    return await build_dashboard(db, portfolio_id)
