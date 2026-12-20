# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, ConfigDict
from typing import Any, Optional
from datetime import date

from app.core.database import get_db
from app.models import Broker
from app.services import broker_service
from app.services.broker_service import BrokerCreate, BrokerUpdate
from app.services.accounts_summary_service import build_accounts_summary
from app.core.errors import api_error


router = APIRouter(tags=["brokers"])


async def _broker_out(broker: Broker, db: AsyncSession) -> BrokerOut:
    """Build BrokerOut with portfolio_ids resolved from join table."""
    portfolio_ids = await broker_service.broker_portfolio_ids(db, broker.id)
    data = {c.name: getattr(broker, c.name) for c in broker.__table__.columns}
    return BrokerOut(**data, portfolio_ids=portfolio_ids)


async def _commit_and_out(db: AsyncSession, broker: Broker) -> BrokerOut:
    """Commits the change made to `broker` and returns it as saved."""
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


async def _get_broker_or_404(db: AsyncSession, broker_id: int) -> Broker:
    broker = await broker_service.get_broker(db, broker_id)
    if broker is None:
        raise api_error(404, "broker.not_found", "Broker not found")
    return broker


class BrokerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    currency: str
    cash_currencies: Optional[list[str]] = None
    commission_schedule: Optional[list[Any]] = None
    allowed_tickers: Optional[list[str]] = None
    default_fee_tickers: Optional[list[str]] = None
    withdrawal_fee_eur: float = 0.0
    withdrawal_first_free: bool = False
    commission_profile: Optional[str] = None
    commission_sale_rate: float = 0.0
    include_fees_in_cump: bool = True
    monthly_free_eur: Optional[float] = None
    above_monthly_rate: float = 0.0
    weekend_rate: Optional[float] = None
    color: Optional[str] = None
    is_cto: bool = False
    portfolio_ids: list[int] = []


class AccountHoldingOut(BaseModel):
    ticker: str
    product_name: str
    category: Optional[str]
    instrument_type: Optional[str] = None
    quantity: float
    last_price: float
    last_price_date: Optional[date]
    last_price_source: str
    value_eur: float
    currency: str


class CashBalanceOut(BaseModel):
    currency: str
    balance: float
    balance_eur: float


class AccountSummaryOut(BaseModel):
    id: int
    name: str
    currency: str
    # Sum of the wallets at today's rate; cash_balances details each wallet (issue #186)
    cash_balance_eur: float
    cash_balances: list[CashBalanceOut]
    positions: list[AccountHoldingOut]
    positions_value_eur: float
    total_eur: float


@router.get("/", response_model=list[BrokerOut])
async def list_brokers(
    portfolio_id: Optional[int] = Query(None),
    db: AsyncSession = Depends(get_db),
):
    brokers = await broker_service.list_brokers(db, portfolio_id)
    return [await _broker_out(b, db) for b in brokers]


@router.post("/", response_model=BrokerOut, status_code=201)
async def create_broker(body: BrokerCreate, db: AsyncSession = Depends(get_db)):
    broker = await broker_service.create_broker(db, body)
    return await _commit_and_out(db, broker)


class PortfolioIdsUpdate(BaseModel):
    portfolio_ids: list[int]


@router.put("/{broker_id}/portfolios", response_model=BrokerOut)
async def update_broker_portfolios(
    broker_id: int,
    body: PortfolioIdsUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Links the broker to exactly these portfolios. Only the links that change are touched:
    unlinking a portfolio deletes its account and, by cascade, the account's cash wallets, so
    an unchanged link must never be deleted and re-created (issue #186)."""
    broker = await _get_broker_or_404(db, broker_id)
    await broker_service.set_broker_portfolios(db, broker_id, body.portfolio_ids)
    return await _commit_and_out(db, broker)


@router.put("/{broker_id}", response_model=BrokerOut)
async def update_broker(
    broker_id: int,
    body: BrokerUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Saves a broker popup in one transaction: only the fields sent change, and a refused
    one (400/422) leaves the broker as it was."""
    broker = await _get_broker_or_404(db, broker_id)
    await broker_service.update_broker(db, broker, body)
    return await _commit_and_out(db, broker)


@router.delete("/{broker_id}", status_code=204)
async def delete_broker(broker_id: int, db: AsyncSession = Depends(get_db)):
    broker = await _get_broker_or_404(db, broker_id)
    await broker_service.delete_broker(db, broker)
    await db.commit()


@router.get("/summary", response_model=list[AccountSummaryOut])
async def get_accounts_summary(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    return await build_accounts_summary(db, portfolio_id)
