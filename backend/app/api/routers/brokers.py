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


class CommissionScheduleUpdate(BaseModel):
    commission_schedule: list[Any]


class AllowedTickersUpdate(BaseModel):
    allowed_tickers: Optional[list[str]] = None


class DefaultFeesUpdate(BaseModel):
    default_fee_tickers: Optional[list[str]] = None


class CommissionSaleRateUpdate(BaseModel):
    commission_sale_rate: float


class IncludeFeesUpdate(BaseModel):
    include_fees_in_cump: bool


class FXCommissionUpdate(BaseModel):
    monthly_free_eur: Optional[float] = None
    above_monthly_rate: float = 0.0
    weekend_rate: Optional[float] = None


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
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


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
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}", response_model=BrokerOut)
async def update_broker(
    broker_id: int,
    body: BrokerUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await _get_broker_or_404(db, broker_id)
    await broker_service.update_broker(db, broker, body)
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.delete("/{broker_id}", status_code=204)
async def delete_broker(broker_id: int, db: AsyncSession = Depends(get_db)):
    broker = await _get_broker_or_404(db, broker_id)
    await broker_service.delete_broker(db, broker)
    await db.commit()


@router.put("/{broker_id}/commission", response_model=BrokerOut)
async def update_commission_schedule(
    broker_id: int,
    body: CommissionScheduleUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await _get_broker_or_404(db, broker_id)
    broker.commission_schedule = body.commission_schedule
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}/sale-rate", response_model=BrokerOut)
async def update_commission_sale_rate(
    broker_id: int,
    body: CommissionSaleRateUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await _get_broker_or_404(db, broker_id)
    broker.commission_sale_rate = body.commission_sale_rate
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}/include-fees", response_model=BrokerOut)
async def update_include_fees_in_cump(
    broker_id: int,
    body: IncludeFeesUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await _get_broker_or_404(db, broker_id)
    broker.include_fees_in_cump = body.include_fees_in_cump
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}/fx-commission", response_model=BrokerOut)
async def update_fx_commission(
    broker_id: int,
    body: FXCommissionUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await _get_broker_or_404(db, broker_id)
    broker.monthly_free_eur = body.monthly_free_eur
    broker.above_monthly_rate = body.above_monthly_rate
    broker.weekend_rate = body.weekend_rate
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}/allowed-tickers", response_model=BrokerOut)
async def update_allowed_tickers(
    broker_id: int,
    body: AllowedTickersUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await _get_broker_or_404(db, broker_id)
    broker.allowed_tickers = body.allowed_tickers
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}/default-fees", response_model=BrokerOut)
async def update_default_fees(
    broker_id: int,
    body: DefaultFeesUpdate,
    db: AsyncSession = Depends(get_db),
):
    """Fee products pre-filled as linked fee lines when a trade is entered on this broker
    (issue #173). Each must be an existing fee product; an empty list is stored as None
    (no setting, the transaction form keeps its default lines)."""
    broker = await _get_broker_or_404(db, broker_id)
    await broker_service.set_default_fee_tickers(db, broker, body.default_fee_tickers)
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.get("/summary", response_model=list[AccountSummaryOut])
async def get_accounts_summary(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    return await build_accounts_summary(db, portfolio_id)
