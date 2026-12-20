# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from pgqueuer import Queries
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, ConfigDict, field_validator
from typing import Optional
from datetime import date as Date

from app.core.database import get_db
from app.core.pgq import get_pgq_queries
from app.models import Transaction
from app.core.errors import api_error
from app.services import transaction_service
from app.services.transaction_service import (
    TransactionCreate,
    TransactionUpdate,
    create_transaction_core,
    update_transaction_core,
    delete_transaction_core,
    trigger_snapshot_recompute,
)

router = APIRouter(tags=["transactions"])


class TransactionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    portfolio_id: int
    account_id: int
    date: Date
    type: str
    ticker: str
    currency: str
    exchange_rate: float
    quantity: float
    unit_price: float
    unit_price_eur: float
    total_amount: float
    total_amount_eur: float
    balance_currency: Optional[float]
    balance_eur: Optional[float]
    # The cash wallet this row moved (None: forex position or share grant), issue #186
    cash_currency: Optional[str] = None
    fractional_parent_id: Optional[int]
    linked_transaction_id: Optional[int]
    operation: Optional[str] = None

    @field_validator("balance_eur", "balance_currency", mode="before")
    @classmethod
    def _normalize_zero(cls, v: object) -> object:
        # Bulk DB updates (balance ± delta) can produce IEEE 754 −0.0 when the
        # result cancels exactly.  −0.0 == 0.0 in Python, so the assignment
        # below converts negative zero to positive zero without touching other values.
        if isinstance(v, float) and v == 0.0:
            return 0.0
        return v


@router.get("/", response_model=list[TransactionOut])
async def list_transactions(
    portfolio_id: int = Query(...),
    account_id: Optional[int] = Query(None),
    ticker: Optional[str] = Query(None),
    currency: Optional[str] = Query(None),
    date_from: Optional[Date] = Query(None),
    date_to: Optional[Date] = Query(None),
    linked_transaction_id: Optional[int] = Query(None),
    skip: int = Query(0),
    limit: int = Query(5000),
    db: AsyncSession = Depends(get_db),
):
    return await transaction_service.list_transactions(
        db, portfolio_id,
        account_id=account_id, ticker=ticker, currency=currency,
        date_from=date_from, date_to=date_to,
        linked_transaction_id=linked_transaction_id, skip=skip, limit=limit,
    )


@router.post("/", response_model=TransactionOut, status_code=201)
async def create_transaction(
    body: TransactionCreate,
    db: AsyncSession = Depends(get_db),
    queries: Queries = Depends(get_pgq_queries),
):
    tx = await create_transaction_core(body, db)
    await db.commit()
    await db.refresh(tx)
    await trigger_snapshot_recompute(tx.portfolio_id, tx.date, queries)
    return tx



async def _get_transaction_or_404(db: AsyncSession, transaction_id: int) -> Transaction:
    tx = await transaction_service.get_transaction(db, transaction_id)
    if tx is None:
        raise api_error(404, "transaction.not_found", "Transaction not found")
    return tx


@router.put("/{transaction_id}", response_model=TransactionOut)
async def update_transaction(
    transaction_id: int,
    body: TransactionUpdate,
    db: AsyncSession = Depends(get_db),
    queries: Queries = Depends(get_pgq_queries),
):
    tx = await _get_transaction_or_404(db, transaction_id)
    old_date = tx.date
    tx = await update_transaction_core(tx, body, db)
    await db.commit()
    await db.refresh(tx)
    # A date moved later leaves the days from the old date stale too.
    await trigger_snapshot_recompute(tx.portfolio_id, min(old_date, tx.date), queries)
    return tx


@router.delete("/{transaction_id}", status_code=204)
async def delete_transaction(
    transaction_id: int,
    db: AsyncSession = Depends(get_db),
    queries: Queries = Depends(get_pgq_queries),
):
    tx = await _get_transaction_or_404(db, transaction_id)
    portfolio_id, tx_date = await delete_transaction_core(tx, db)
    await db.commit()
    await trigger_snapshot_recompute(portfolio_id, tx_date, queries)
