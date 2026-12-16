# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel
from typing import Optional
from datetime import date

from app.core.database import get_db
from app.models import DailySnapshot
from app.services.price_service import r2
from app.services.dashboard_service import get_liquidity_eur, get_cash_by_currency
from app.services.valuation_service import load_pool_values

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
    latest_snapshot_result = await db.execute(
        select(DailySnapshot)
        .where(DailySnapshot.portfolio_id == portfolio_id)
        .order_by(DailySnapshot.date.desc())
        .limit(1)
    )
    latest_snapshot = latest_snapshot_result.scalar_one_or_none()

    pools, pool_values = await load_pool_values(db, portfolio_id)
    if not pools:
        return DashboardOut(
            total_eur=0.0, invested_eur=0.0, offensive_eur=0.0, defensive_eur=0.0,
            pools=[], liquidity_eur=0.0, last_updated=None,
        )
    liquidity_eur = await get_liquidity_eur(db, portfolio_id)
    last_updated = latest_snapshot.date if latest_snapshot else None

    invested_eur = sum(pool_values.values())
    total_eur = invested_eur + liquidity_eur
    offensive_eur = sum(pool_values[p.id] for p in pools if p.strategy == "Offensive")
    defensive_eur = sum(pool_values[p.id] for p in pools if p.strategy == "Defensive")

    pool_dashboards: list[PoolDashboard] = []
    for pool in pools:
        pool_val = pool_values[pool.id]

        # Allocation % is relative to invested assets only — uninvested cash sits
        # outside the Offensive/Defensive pool strategy and would otherwise dilute
        # every pool's share and distort its gap vs. target_pct.
        current_pct = (pool_val / invested_eur * 100) if invested_eur > 0 else 0.0
        gap_pct = current_pct - (pool.target_pct * 100)

        pool_dashboards.append(
            PoolDashboard(
                id=pool.id,
                name=pool.name,
                strategy=pool.strategy,
                target_pct=pool.target_pct,
                current_value_eur=r2(pool_val),
                current_pct=round(current_pct, 2),
                gap_pct=round(gap_pct, 2),
                color=pool.color,
            )
        )

    return DashboardOut(
        total_eur=r2(total_eur),
        invested_eur=r2(invested_eur),
        offensive_eur=r2(offensive_eur),
        defensive_eur=r2(defensive_eur),
        pools=pool_dashboards,
        liquidity_eur=r2(liquidity_eur),
        cash_by_currency=await get_cash_by_currency(db, portfolio_id),
        last_updated=last_updated,
    )
