# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, ConfigDict
from typing import Optional
from datetime import datetime

from app.core.database import get_db
from app.models import Pool
from app.services import pool_service
from app.services.etf_holdings_service import compute_pool_lookthrough
from app.core.errors import api_error

router = APIRouter(tags=["pools"])


class PoolCreate(BaseModel):
    portfolio_id: int
    name: str
    strategy: str
    target_pct: float
    is_active: bool = True
    color: Optional[str] = None


class PoolUpdate(BaseModel):
    name: Optional[str] = None
    strategy: Optional[str] = None
    target_pct: Optional[float] = None
    is_active: Optional[bool] = None
    color: Optional[str] = None


class PoolProductAdd(BaseModel):
    ticker: str


class PoolOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    portfolio_id: int
    name: str
    strategy: str
    target_pct: float
    is_active: bool
    color: Optional[str] = None


class PoolListOut(PoolOut):
    """A pool in the pools list, with its number of assigned tickers."""

    product_count: int


class PoolProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    pool_id: int
    ticker: str


class AllocationEntryOut(BaseModel):
    key: str      # underlying ticker (by_company) or raw Yahoo sector key (by_sector)
    label: str    # company name (by_company) or raw sector key, frontend i18n-translates it
    value_eur: float
    pct: float


class PoolAllocationOut(BaseModel):
    pool_id: int
    pool_name: str
    total_eur: float
    by_sector: list[AllocationEntryOut]
    by_company: list[AllocationEntryOut]
    unclassified_eur: float
    unclassified_pct: float
    holdings_updated_at: Optional[datetime] = None


async def _get_pool_or_404(db: AsyncSession, pool_id: int) -> Pool:
    pool = await pool_service.get_pool(db, pool_id)
    if pool is None:
        raise api_error(404, "pool.not_found", "Pool not found")
    return pool


@router.get("/", response_model=list[PoolListOut])
async def list_pools(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    return [
        PoolListOut(**PoolOut.model_validate(pool).model_dump(), product_count=count)
        for pool, count in await pool_service.list_pools(db, portfolio_id)
    ]


@router.post("/", response_model=PoolOut, status_code=201)
async def create_pool(body: PoolCreate, db: AsyncSession = Depends(get_db)):
    pool = pool_service.create_pool(db, body.model_dump())
    await db.commit()
    await db.refresh(pool)
    return pool


@router.put("/{pool_id}", response_model=PoolOut)
async def update_pool(
    pool_id: int,
    body: PoolUpdate,
    db: AsyncSession = Depends(get_db),
):
    pool = await _get_pool_or_404(db, pool_id)
    pool_service.update_pool(pool, body.model_dump(exclude_unset=True))
    await db.commit()
    await db.refresh(pool)
    return pool


@router.delete("/{pool_id}", status_code=204)
async def delete_pool(pool_id: int, db: AsyncSession = Depends(get_db)):
    pool = await _get_pool_or_404(db, pool_id)
    await pool_service.delete_pool(db, pool)
    await db.commit()


@router.get("/{pool_id}/products", response_model=list[PoolProductOut])
async def list_pool_products(pool_id: int, db: AsyncSession = Depends(get_db)):
    return await pool_service.list_pool_products(db, pool_id)


@router.get("/{pool_id}/allocation", response_model=PoolAllocationOut)
async def get_pool_allocation(
    pool_id: int,
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """
    Look-through sector/company allocation for this pool: every ETF's top-10 holdings
    decomposed and merged with any directly held stock exposure to the same underlying
    ticker/sector — see app.services.etf_holdings_service.compute_pool_lookthrough.
    """
    allocation = await compute_pool_lookthrough(db, portfolio_id, pool_id)
    if allocation is None:
        raise api_error(404, "pool.not_found", "Pool not found")
    return allocation


@router.post("/{pool_id}/products", response_model=PoolProductOut, status_code=201)
async def add_product_to_pool(
    pool_id: int,
    body: PoolProductAdd,
    db: AsyncSession = Depends(get_db),
):
    pool = await _get_pool_or_404(db, pool_id)
    pp = await pool_service.add_ticker_to_pool(db, pool, body.ticker)
    await db.commit()
    await db.refresh(pp)
    return pp


@router.delete("/{pool_id}/products/{ticker}", status_code=204)
async def remove_product_from_pool(
    pool_id: int,
    ticker: str,
    db: AsyncSession = Depends(get_db),
):
    pp = await pool_service.get_pool_product(db, pool_id, ticker)
    if not pp:
        raise api_error(404, "pool.ticker_not_in_pool", "Ticker not found in pool")
    await pool_service.remove_pool_product(db, pp)
    await db.commit()
