# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from pydantic import BaseModel, ConfigDict, field_validator
from typing import Any, Optional
from datetime import date

from app.core.database import get_db
from app.models import Broker, Transaction, Product, PortfolioAccount
from app.services.cash_service import (
    account_wallets, broker_wallets, cash_ticker_clause, check_wallets_change, ensure_cash_products,
)
from app.services.price_service import _to_eur, r2, held_quantity, get_forex_position_adjustments, position_value_eur
from app.api.routers.dashboard import _get_spot_rates
from app.services.dashboard_service import _get_latest_price_rows
from app.api.deps import get_or_404, ensure_unreferenced


router = APIRouter(tags=["brokers"])


async def _broker_out(broker: Broker, db: AsyncSession) -> BrokerOut:
    """Build BrokerOut with portfolio_ids resolved from join table."""
    pa_rows = await db.execute(
        select(PortfolioAccount.portfolio_id).where(PortfolioAccount.broker_id == broker.id)
    )
    portfolio_ids = [r[0] for r in pa_rows.all()]
    data = {c.name: getattr(broker, c.name) for c in broker.__table__.columns}
    return BrokerOut(**data, portfolio_ids=portfolio_ids)


def _currency_code(v: str) -> str:
    code = v.strip().upper()
    if len(code) != 3 or not code.isalpha():
        raise ValueError(f"{v!r} is not a 3-letter currency code")
    return code


def _currency_list(v: Optional[list[str]]) -> Optional[list[str]]:
    """Normalizes a list of currency codes (upper case, no duplicates, order kept); an empty
    list means none (None)."""
    if v is None:
        return None
    codes = list(dict.fromkeys(_currency_code(c) for c in v))
    return codes or None


def _normalized_wallets(currency: str, cash_currencies: Optional[list[str]]) -> Optional[list[str]]:
    """cash_currencies without the main currency (already a wallet), None when empty."""
    rest = [c for c in (cash_currencies or []) if c != currency]
    return rest or None


class BrokerCreate(BaseModel):
    name: str
    currency: str = "EUR"
    # Currencies held in cash besides the main one (issue #186)
    cash_currencies: Optional[list[str]] = None
    color: Optional[str] = None
    is_cto: bool = False
    portfolio_ids: list[int] = []

    @field_validator("currency")
    @classmethod
    def _check_currency(cls, v: str) -> str:
        return _currency_code(v)

    @field_validator("cash_currencies")
    @classmethod
    def _check_cash_currencies(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        return _currency_list(v)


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


class BrokerUpdate(BaseModel):
    name: Optional[str] = None
    currency: Optional[str] = None
    cash_currencies: Optional[list[str]] = None
    color: Optional[str] = None
    is_cto: Optional[bool] = None

    @field_validator("currency")
    @classmethod
    def _currency_not_null(cls, v: Optional[str]) -> str:
        if v is None:
            raise ValueError("currency cannot be null")
        return _currency_code(v)

    @field_validator("cash_currencies")
    @classmethod
    def _check_cash_currencies(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        return _currency_list(v)

    @field_validator("is_cto")
    @classmethod
    def _is_cto_not_null(cls, v: Optional[bool]) -> bool:
        # Omitting is_cto leaves it unchanged (exclude_unset); an explicit null would
        # hit the column's NOT NULL constraint, so reject it as a 422 instead of a 500.
        if v is None:
            raise ValueError("is_cto cannot be null")
        return v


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
    if portfolio_id is not None:
        stmt = (
            select(Broker)
            .join(PortfolioAccount, PortfolioAccount.broker_id == Broker.id)
            .where(PortfolioAccount.portfolio_id == portfolio_id)
            .order_by(Broker.id)
        )
    else:
        stmt = select(Broker).order_by(Broker.id)
    result = await db.execute(stmt)
    brokers = result.scalars().all()
    return [await _broker_out(b, db) for b in brokers]


@router.post("/", response_model=BrokerOut, status_code=201)
async def create_broker(body: BrokerCreate, db: AsyncSession = Depends(get_db)):
    broker = Broker(**body.model_dump(exclude={"portfolio_ids", "cash_currencies"}))
    broker.cash_currencies = _normalized_wallets(body.currency, body.cash_currencies)
    db.add(broker)
    await db.flush()
    for pid in body.portfolio_ids:
        db.add(PortfolioAccount(portfolio_id=pid, broker_id=broker.id))
    await ensure_cash_products(db, [c for c in broker_wallets(broker) if c != "EUR"])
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
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
    existing = await db.execute(
        select(PortfolioAccount).where(PortfolioAccount.broker_id == broker_id)
    )
    wanted = set(body.portfolio_ids)
    linked = set()
    for link in existing.scalars().all():
        linked.add(link.portfolio_id)
        if link.portfolio_id not in wanted:
            await db.delete(link)
    for pid in sorted(wanted - linked):
        db.add(PortfolioAccount(portfolio_id=pid, broker_id=broker_id))
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.put("/{broker_id}", response_model=BrokerOut)
async def update_broker(
    broker_id: int,
    body: BrokerUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
    updates = body.model_dump(exclude_unset=True)
    if "currency" in updates or "cash_currencies" in updates:
        currency = updates.pop("currency", broker.currency)
        cash_currencies = _normalized_wallets(
            currency, updates.pop("cash_currencies", broker.cash_currencies),
        )
        await check_wallets_change(db, broker, [currency, *(cash_currencies or [])])
        broker.currency = currency
        broker.cash_currencies = cash_currencies
    for field, value in updates.items():
        setattr(broker, field, value)
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.delete("/{broker_id}", status_code=204)
async def delete_broker(broker_id: int, db: AsyncSession = Depends(get_db)):
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
    await ensure_unreferenced(
        db, Transaction.account_id, broker_id,
        lambda n: f"Cannot delete: {n} transaction(s) are linked to this broker.",
    )
    await db.delete(broker)
    await db.commit()


@router.put("/{broker_id}/commission", response_model=BrokerOut)
async def update_commission_schedule(
    broker_id: int,
    body: CommissionScheduleUpdate,
    db: AsyncSession = Depends(get_db),
):
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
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
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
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
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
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
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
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
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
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
    broker = await get_or_404(db, Broker.id, broker_id, "Broker not found")
    tickers = body.default_fee_tickers or []
    if tickers:
        known = set((await db.execute(
            select(Product.ticker).where(Product.ticker.in_(tickers), Product.category == "Frais")
        )).scalars().all())
        unknown = [t for t in tickers if t not in known]
        if unknown:
            raise HTTPException(status_code=400, detail=f"Unknown fee product(s): {', '.join(unknown)}")
    broker.default_fee_tickers = tickers or None
    await db.commit()
    await db.refresh(broker)
    return await _broker_out(broker, db)


@router.get("/summary", response_model=list[AccountSummaryOut])
async def get_accounts_summary(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    # 1. Brokers for this portfolio + their cash wallets (account_cash_balances)
    broker_ids = list((await db.execute(
        select(PortfolioAccount.broker_id).where(PortfolioAccount.portfolio_id == portfolio_id)
    )).scalars().all())
    if not broker_ids:
        return []
    wallets_by_broker: dict[int, dict[str, float]] = {}
    for w in await account_wallets(db, portfolio_id):
        wallets_by_broker.setdefault(w.broker_id, {})[w.currency] = w.balance

    brokers_result = await db.execute(
        select(Broker).where(Broker.id.in_(broker_ids)).order_by(Broker.id)
    )
    brokers = brokers_result.scalars().all()

    # 2. Per-broker positions: sum qty by (account_id, ticker) excluding the cash products
    qty_result = await db.execute(
        select(
            Transaction.account_id,
            Transaction.ticker,
            func.sum(Transaction.quantity).label("qty"),
        )
        .where(
            Transaction.portfolio_id == portfolio_id,
            Transaction.type == "Actif",
            ~cash_ticker_clause(Transaction.ticker),
        )
        .group_by(Transaction.account_id, Transaction.ticker)
    )
    raw_positions: dict[int, dict[str, float]] = {}
    for row in qty_result.all():
        raw_positions.setdefault(row.account_id, {})[row.ticker] = float(row.qty)

    # Adjust forex holdings for fees paid in, and income credited in, the foreign currency —
    # per account, since a fee or interest on one account must never adjust another
    # account's forex position. Zero-sum tickers are kept until here: a forex position
    # whose Actif rows net to zero can still be held thanks to its income.
    all_tickers_seen = {t for tickers in raw_positions.values() for t in tickers}
    zero_sum = {(a, t) for a, tickers in raw_positions.items() for t, q in tickers.items() if q == 0}
    adjustments = await get_forex_position_adjustments(
        db, portfolio_id, list(all_tickers_seen), group_by_account=True,
    )
    for (account_id, ticker), adj in adjustments.items():
        if adj:
            raw_positions[account_id][ticker] = max(0.0, raw_positions[account_id][ticker] + adj)
    for account_id, ticker in zero_sum:
        if raw_positions[account_id][ticker] == 0:
            del raw_positions[account_id][ticker]

    # 3. Product metadata
    all_tickers: set[str] = set()
    for tickers in raw_positions.values():
        all_tickers.update(tickers.keys())

    products_result = await db.execute(
        select(Product.ticker, Product.name, Product.category, Product.instrument_type)
        .where(Product.ticker.in_(all_tickers))
    )
    product_meta: dict[str, tuple[str, str, str]] = {
        r.ticker: (r.name, r.category, r.instrument_type) for r in products_result.all()
    }

    # 4. Latest prices
    price_meta = await _get_latest_price_rows(db, list(all_tickers))

    spot_rates = await _get_spot_rates(db)

    # 5. Build summary per broker
    summaries = []
    for broker in brokers:
        # Every wallet the broker declares (a wallet can't be removed while it holds cash,
        # see check_wallets_change), at 0 until its first movement
        held_cash = wallets_by_broker.get(broker.id, {})
        cash_balances = [
            CashBalanceOut(
                currency=c, balance=held_cash.get(c, 0.0),
                balance_eur=r2(_to_eur(held_cash.get(c, 0.0), c, spot_rates)),
            )
            for c in broker_wallets(broker)
        ]
        cash_balance = r2(sum(cb.balance_eur for cb in cash_balances))
        tickers_in_broker = raw_positions.get(broker.id, {})
        positions_out: list[AccountHoldingOut] = []
        positions_value = 0.0

        for ticker, raw_qty in tickers_in_broker.items():
            pname, category, instrument_type = product_meta.get(ticker, (ticker, "", ""))
            pm = price_meta.get(ticker)
            price = pm.price if pm else 0.0
            currency = pm.currency if pm else "EUR"

            held = held_quantity(raw_qty, instrument_type)

            if held == 0:
                continue

            value_eur = position_value_eur(held, _to_eur(price, currency, spot_rates), instrument_type)

            positions_value += value_eur
            positions_out.append(AccountHoldingOut(
                ticker=ticker,
                product_name=pname,
                category=category or None,
                instrument_type=instrument_type or None,
                quantity=round(held, 6),
                last_price=round(price, 4),
                last_price_date=pm.date if pm else None,
                last_price_source=pm.source if pm else "unknown",
                value_eur=r2(value_eur),
                currency=currency,
            ))

        positions_out.sort(key=lambda p: p.product_name.lower())

        summaries.append(AccountSummaryOut(
            id=broker.id,
            name=broker.name,
            currency=broker.currency,
            cash_balance_eur=cash_balance,
            cash_balances=cash_balances,
            positions=positions_out,
            positions_value_eur=r2(positions_value),
            total_eur=r2(cash_balance + positions_value),
        ))

    return summaries
