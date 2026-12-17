# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Fiscal carry-forward (moins-values reportables) router.

GET    /fiscal/carry-forward/?portfolio_id=X  → list all for a portfolio, ordered by tax_year DESC
POST   /fiscal/carry-forward/                 → create
PUT    /fiscal/carry-forward/{id}             → update amount_eur
DELETE /fiscal/carry-forward/{id}             → delete
"""
from __future__ import annotations

from datetime import date
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.fiscal import FiscalCarryForward
from app.services import fiscal_service
from app.core.errors import api_error

router = APIRouter(tags=["fiscal"])


# ── Pydantic schemas ──────────────────────────────────────────────────────────

class CarryForwardCreate(BaseModel):
    portfolio_id: int
    tax_year: int
    amount_eur: float


class CarryForwardUpdate(BaseModel):
    amount_eur: float


class CarryForwardOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    portfolio_id: int
    tax_year: int
    amount_eur: float


# ── Endpoints ─────────────────────────────────────────────────────────────────

async def _get_entry_or_404(db: AsyncSession, entry_id: int) -> FiscalCarryForward:
    entry = await fiscal_service.get_carry_forward(db, entry_id)
    if entry is None:
        raise api_error(404, "fiscal.entry_not_found", "Entry not found.")
    return entry


@router.get("/carry-forward/", response_model=list[CarryForwardOut])
async def list_carry_forwards(
    portfolio_id: int,
    db: AsyncSession = Depends(get_db),
):
    return await fiscal_service.list_carry_forwards(db, portfolio_id)


@router.post("/carry-forward/", response_model=CarryForwardOut, status_code=201)
async def create_carry_forward(
    body: CarryForwardCreate,
    db: AsyncSession = Depends(get_db),
):
    entry = fiscal_service.create_carry_forward(db, body.portfolio_id, body.tax_year, body.amount_eur)
    try:
        await db.commit()
        await db.refresh(entry)
    except IntegrityError:
        await db.rollback()
        raise api_error(
            400, "fiscal.entry_exists",
            "An entry already exists for tax year {tax_year} in this portfolio.", tax_year=body.tax_year,
        )
    return entry


@router.put("/carry-forward/{entry_id}", response_model=CarryForwardOut)
async def update_carry_forward(
    entry_id: int,
    body: CarryForwardUpdate,
    db: AsyncSession = Depends(get_db),
):
    entry = await _get_entry_or_404(db, entry_id)
    fiscal_service.update_carry_forward(entry, body.amount_eur)
    await db.commit()
    await db.refresh(entry)
    return entry


@router.delete("/carry-forward/{entry_id}", status_code=204)
async def delete_carry_forward(
    entry_id: int,
    db: AsyncSession = Depends(get_db),
):
    entry = await _get_entry_or_404(db, entry_id)
    await fiscal_service.delete_carry_forward(db, entry)
    await db.commit()


# ── Current-year realized PV (CTO only, excl. forex), see fiscal_service ────────


class FiscalPvDetail(BaseModel):
    date: str
    ticker: str
    product_name: str
    qty_sold: float
    realized_pv: float
    account_id: int
    # Execution price of the sale, in its own currency and at the broker's contractual rate.
    sell_price: float
    sell_currency: str
    sell_price_eur: float


class FiscalLossCandidate(BaseModel):
    account_id: int
    ticker: str
    product_name: str
    qty_held: float
    cump: float
    current_value_eur: float
    unrealized_pv: float
    # The latest known quote the loss estimate is based on: the native price is what the
    # user types into the broker's order form, the date shows whether the quote is stale.
    price: float
    price_currency: str
    price_eur: float
    price_date: date


class FiscalCurrentYearPv(BaseModel):
    year: int
    net_realized_pv: float
    details: list[FiscalPvDetail]
    loss_harvesting_candidates: list[FiscalLossCandidate]


@router.get("/current-year-pv/", response_model=FiscalCurrentYearPv)
async def get_current_year_pv(
    portfolio_id: int,
    year: int | None = None,
    db: AsyncSession = Depends(get_db),
):
    """Realized net PV of the tax year from CTO accounts only (excl. forex tickers), plus the
    held CTO positions at an unrealized loss right now (year-end loss-harvesting candidates)."""
    return await fiscal_service.compute_current_year_pv(db, portfolio_id, year)
