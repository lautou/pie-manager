# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, ConfigDict
from typing import Optional
from datetime import date

from app.core.errors import api_error
from app.core.database import get_db
from app.services.snapshot_service import (
    compute_monthly_snapshot,
    list_daily_snapshots as load_daily_snapshots,
)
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


@router.get("/daily", response_model=list[DailySnapshotOut])
async def list_daily_snapshots(
    portfolio_id: int = Query(...),
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
):
    return await load_daily_snapshots(db, portfolio_id, date_from, date_to)


@router.get("/twrr")
async def get_twrr(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Daily TWRR index series (base 100): whole portfolio, offensive/defensive strategies,
    each pool and each position. See twrr_service.compute_twrr_report.

    Returned as a JSONResponse: the report already holds only JSON types (ISO date strings,
    floats), and FastAPI's default jsonable_encoder pass over its tens of thousands of points
    took longer than json.dumps itself (~0.14 s against ~0.02 s on a real portfolio)."""
    return JSONResponse(await compute_twrr_report(db, portfolio_id))


@router.post("/monthly", response_model=MonthlySnapshotOut, status_code=201)
async def create_monthly_snapshot(
    body: MonthlySnapshotCreate,
    db: AsyncSession = Depends(get_db),
):
    try:
        snapshot = await compute_monthly_snapshot(db, body.portfolio_id, body.date)
    except ValueError:
        raise api_error(422, "snapshot.no_daily_snapshot",
                        "No daily snapshot for this portfolio on {date}", date=body.date.isoformat())
    return snapshot
