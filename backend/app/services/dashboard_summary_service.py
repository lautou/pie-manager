# SPDX-License-Identifier: AGPL-3.0-or-later
"""The dashboard's headline figures (`GET /api/dashboard/`): pool values and allocation,
the Offensive/Defensive split and the cash held.

Kept apart from dashboard_service, which valuation_service itself imports (holdings), so
this module can use load_pool_values without an import cycle.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import DailySnapshot
from app.services.dashboard_service import get_cash_by_currency, get_liquidity_eur
from app.services.price_service import r2
from app.services.valuation_service import load_pool_values


async def build_dashboard(db: AsyncSession, portfolio_id: int) -> dict:
    latest_snapshot = (await db.execute(
        select(DailySnapshot)
        .where(DailySnapshot.portfolio_id == portfolio_id)
        .order_by(DailySnapshot.date.desc())
        .limit(1)
    )).scalar_one_or_none()

    pools, pool_values = await load_pool_values(db, portfolio_id)
    if not pools:
        return {
            "total_eur": 0.0, "invested_eur": 0.0, "offensive_eur": 0.0, "defensive_eur": 0.0,
            "pools": [], "liquidity_eur": 0.0, "cash_by_currency": [], "last_updated": None,
        }
    liquidity_eur = await get_liquidity_eur(db, portfolio_id)

    invested_eur = sum(pool_values.values())
    total_eur = invested_eur + liquidity_eur
    offensive_eur = sum(pool_values[p.id] for p in pools if p.strategy == "Offensive")
    defensive_eur = sum(pool_values[p.id] for p in pools if p.strategy == "Defensive")

    pool_rows: list[dict] = []
    for pool in pools:
        pool_val = pool_values[pool.id]
        # Allocation % is relative to invested assets only: uninvested cash sits outside the
        # Offensive/Defensive strategy and would dilute every pool's share and its gap.
        current_pct = (pool_val / invested_eur * 100) if invested_eur > 0 else 0.0
        gap_pct = current_pct - (pool.target_pct * 100)
        pool_rows.append({
            "id": pool.id,
            "name": pool.name,
            "strategy": pool.strategy,
            "target_pct": pool.target_pct,
            "current_value_eur": r2(pool_val),
            "current_pct": round(current_pct, 2),
            "gap_pct": round(gap_pct, 2),
            "color": pool.color,
        })

    return {
        "total_eur": r2(total_eur),
        "invested_eur": r2(invested_eur),
        "offensive_eur": r2(offensive_eur),
        "defensive_eur": r2(defensive_eur),
        "pools": pool_rows,
        "liquidity_eur": r2(liquidity_eur),
        "cash_by_currency": await get_cash_by_currency(db, portfolio_id),
        "last_updated": latest_snapshot.date if latest_snapshot else None,
    }
