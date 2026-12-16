# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel, ConfigDict
from typing import Optional
from datetime import date

from app.core.errors import api_error
from app.core.database import get_db
from app.models import DailySnapshot, MonthlySnapshot, Pool
from app.services.price_service import r2
from app.services.snapshot_service import dedupe_snapshots_by_date
from app.services.twrr_service import compute_twrr_report

router = APIRouter(tags=["snapshots"])



class MonthlySnapshotCreate(BaseModel):
    portfolio_id: int
    date: date


class DailySnapshotOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    portfolio_id: int
    date: date
    total_eur: float
    offensive_eur: Optional[float]
    defensive_eur: Optional[float]
    cash_eur: Optional[float] = None


class MonthlySnapshotOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    portfolio_id: int
    date: date
    total_eur: float
    offensive_eur: Optional[float]
    defensive_eur: Optional[float]
    contributions_eur: Optional[float]
    performance_pct: Optional[float]
    performance_index: Optional[float]


class PoolValue(BaseModel):
    pool_id: int
    pool_name: str
    strategy: str
    value_eur: float


class DailyWithPoolsOut(BaseModel):
    date: date
    total_eur: float
    offensive_eur: float
    defensive_eur: float
    pools: list[PoolValue]


@router.get("/daily-with-pools", response_model=list[DailyWithPoolsOut])
async def list_daily_with_pools(
    portfolio_id: int = Query(...),
    date_from: Optional[date] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Returns daily snapshots with per-pool breakdown, ordered ascending for charts."""
    from sqlalchemy.orm import selectinload

    # Fetch pools for this portfolio (name + strategy)
    pools_result = await db.execute(
        select(Pool).where(Pool.portfolio_id == portfolio_id, Pool.is_active == True)  # noqa: E712
    )
    pools = {p.id: p for p in pools_result.scalars().all()}

    # Fetch daily snapshots + pool breakdown
    stmt = (
        select(DailySnapshot)
        .where(DailySnapshot.portfolio_id == portfolio_id, DailySnapshot.total_eur > 0)
        .options(selectinload(DailySnapshot.pool_snapshots))
        .order_by(DailySnapshot.date.asc())
    )
    if date_from:
        stmt = stmt.where(DailySnapshot.date >= date_from)

    result = await db.execute(stmt)
    all_snaps = result.scalars().all()

    snapshots = dedupe_snapshots_by_date(all_snaps)

    out = []
    for snap in snapshots:
        # Deduplicate pool snapshots: keep latest value per pool
        pool_latest: dict[int, float] = {}
        for ps in snap.pool_snapshots:
            if ps.pool_id not in pool_latest:
                pool_latest[ps.pool_id] = ps.value_eur
        pool_values = []
        seen_pools: set[int] = set()
        for ps in snap.pool_snapshots:
            if ps.pool_id in seen_pools:
                continue
            seen_pools.add(ps.pool_id)
            pool = pools.get(ps.pool_id)
            if pool:
                pool_values.append(PoolValue(
                    pool_id=ps.pool_id,
                    pool_name=pool.name,
                    strategy=pool.strategy,
                    value_eur=r2(ps.value_eur),
                ))
        out.append(DailyWithPoolsOut(
            date=snap.date,
            total_eur=r2(snap.total_eur),
            offensive_eur=r2(snap.offensive_eur or 0),
            defensive_eur=r2(snap.defensive_eur or 0),
            pools=pool_values,
        ))
    return out


@router.get("/daily", response_model=list[DailySnapshotOut])
async def list_daily_snapshots(
    portfolio_id: int = Query(...),
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(DailySnapshot).where(DailySnapshot.portfolio_id == portfolio_id)
    if date_from:
        stmt = stmt.where(DailySnapshot.date >= date_from)
    if date_to:
        stmt = stmt.where(DailySnapshot.date <= date_to)
    stmt = stmt.order_by(DailySnapshot.date.desc())
    result = await db.execute(stmt)
    return result.scalars().all()


@router.get("/monthly", response_model=list[MonthlySnapshotOut])
async def list_monthly_snapshots(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(MonthlySnapshot)
        .where(MonthlySnapshot.portfolio_id == portfolio_id)
        .order_by(MonthlySnapshot.date.desc())
    )
    return result.scalars().all()


@router.get("/twrr")
async def get_twrr(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Daily TWRR index series (base 100): whole portfolio, offensive/defensive strategies,
    each pool and each position. See twrr_service.compute_twrr_report."""
    return await compute_twrr_report(db, portfolio_id)


@router.post("/monthly", response_model=MonthlySnapshotOut, status_code=201)
async def create_monthly_snapshot(
    body: MonthlySnapshotCreate,
    db: AsyncSession = Depends(get_db),
):
    from app.services.snapshot_service import compute_monthly_snapshot

    try:
        snapshot = await compute_monthly_snapshot(db, body.portfolio_id, body.date)
    except ValueError:
        raise api_error(422, "snapshot.no_daily_snapshot",
                        "No daily snapshot for this portfolio on {date}", date=body.date.isoformat())
    return snapshot
