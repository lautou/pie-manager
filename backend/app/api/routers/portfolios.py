# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from datetime import date as Date, datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends
from pgqueuer import Queries
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, ConfigDict, field_serializer

from app.core.database import get_db
from app.core.pgq import get_pgq_queries
from app.models import Portfolio
from app.services import portfolio_service
from app.utils.datetime_utils import to_utc_iso
from app.core.errors import api_error
from app.services.demo_portfolio_service import DEMO_HISTORY_DAYS, build_demo_portfolio
from app.services.transaction_service import trigger_snapshot_recompute

router = APIRouter(tags=["portfolios"])


class PortfolioCreate(BaseModel):
    name: str


class PortfolioRename(BaseModel):
    name: str


class PortfolioOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    created_at: Optional[datetime] = None

    @field_serializer("created_at")
    def _serialize_created_at(self, dt: Optional[datetime]) -> Optional[str]:
        return to_utc_iso(dt)


async def _get_portfolio_or_404(db: AsyncSession, portfolio_id: int) -> Portfolio:
    portfolio = await portfolio_service.get_portfolio_by_id(db, portfolio_id)
    if portfolio is None:
        raise api_error(404, "portfolio.not_found", "Portfolio not found")
    return portfolio


@router.get("/", response_model=list[PortfolioOut])
async def list_portfolios(db: AsyncSession = Depends(get_db)):
    return await portfolio_service.list_portfolios(db)


@router.post("/", response_model=PortfolioOut, status_code=201)
async def create_portfolio(body: PortfolioCreate, db: AsyncSession = Depends(get_db)):
    portfolio = await portfolio_service.create_portfolio(db, body.name.strip())
    await db.commit()
    await db.refresh(portfolio)
    return portfolio


@router.post("/demo", response_model=PortfolioOut, status_code=201)
async def create_demo_portfolio(
    db: AsyncSession = Depends(get_db),
    queries: Queries = Depends(get_pgq_queries),
):
    """Generate a small fictional portfolio to explore the app (see demo_portfolio_service)."""
    portfolio = await build_demo_portfolio(db)
    await db.commit()
    await db.refresh(portfolio)
    await trigger_snapshot_recompute(portfolio.id, Date.today() - timedelta(days=DEMO_HISTORY_DAYS), queries)
    return portfolio


@router.get("/{portfolio_id}", response_model=PortfolioOut)
async def get_portfolio(portfolio_id: int, db: AsyncSession = Depends(get_db)):
    return await _get_portfolio_or_404(db, portfolio_id)


@router.put("/{portfolio_id}", response_model=PortfolioOut)
async def rename_portfolio(portfolio_id: int, body: PortfolioRename, db: AsyncSession = Depends(get_db)):
    portfolio = await _get_portfolio_or_404(db, portfolio_id)
    await portfolio_service.rename_portfolio(db, portfolio, body.name.strip())
    await db.commit()
    await db.refresh(portfolio)
    return portfolio


@router.delete("/{portfolio_id}", status_code=204)
async def delete_portfolio(portfolio_id: int, db: AsyncSession = Depends(get_db)):
    portfolio = await _get_portfolio_or_404(db, portfolio_id)
    await portfolio_service.delete_portfolio(db, portfolio)
    await db.commit()
