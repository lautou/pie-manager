# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from datetime import date as Date, datetime, timedelta
from typing import Optional

from fastapi import APIRouter, Depends
from pgqueuer import Queries
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, text
from pydantic import BaseModel, ConfigDict, field_serializer

from app.core.database import get_db
from app.core.pgq import get_pgq_queries
from app.models import Portfolio
from app.utils.datetime_utils import to_utc_iso
from app.api.deps import get_or_404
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


@router.get("/", response_model=list[PortfolioOut])
async def list_portfolios(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Portfolio).order_by(Portfolio.created_at))
    return result.scalars().all()


@router.post("/", response_model=PortfolioOut, status_code=201)
async def create_portfolio(body: PortfolioCreate, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(Portfolio).where(Portfolio.name == body.name.strip()))
    if existing.scalar_one_or_none():
        raise api_error(409, "portfolio.name_exists", "A portfolio with that name already exists")
    portfolio = Portfolio(name=body.name.strip())
    db.add(portfolio)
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
    return await get_or_404(db, Portfolio.id, portfolio_id, "portfolio.not_found", "Portfolio not found")


@router.put("/{portfolio_id}", response_model=PortfolioOut)
async def rename_portfolio(portfolio_id: int, body: PortfolioRename, db: AsyncSession = Depends(get_db)):
    portfolio = await get_or_404(db, Portfolio.id, portfolio_id, "portfolio.not_found", "Portfolio not found")
    conflict = await db.execute(
        select(Portfolio).where(Portfolio.name == body.name.strip(), Portfolio.id != portfolio_id)
    )
    if conflict.scalar_one_or_none():
        raise api_error(409, "portfolio.name_in_use", "That name is already in use")
    portfolio.name = body.name.strip()
    await db.commit()
    await db.refresh(portfolio)
    return portfolio


@router.delete("/{portfolio_id}", status_code=204)
async def delete_portfolio(portfolio_id: int, db: AsyncSession = Depends(get_db)):
    portfolio = await get_or_404(db, Portfolio.id, portfolio_id, "portfolio.not_found", "Portfolio not found")

    # Cascade-delete in correct FK order (no DB-level CASCADE on portfolio_id FKs)
    await db.execute(text(
        "DELETE FROM daily_snapshots WHERE portfolio_id = :uid"
    ), {"uid": portfolio_id})  # cascade → daily_pool_snapshots
    await db.execute(text("DELETE FROM monthly_snapshots WHERE portfolio_id = :uid"), {"uid": portfolio_id})
    await db.execute(text("DELETE FROM transactions WHERE portfolio_id = :uid"), {"uid": portfolio_id})
    # pool_products reference pools → delete pool_products first
    await db.execute(text(
        "DELETE FROM pool_products WHERE pool_id IN (SELECT id FROM pools WHERE portfolio_id = :uid)"
    ), {"uid": portfolio_id})
    await db.execute(text("DELETE FROM pools WHERE portfolio_id = :uid"), {"uid": portfolio_id})
    # portfolio_accounts cascade is handled by ON DELETE CASCADE on the FK
    await db.delete(portfolio)
    await db.commit()
