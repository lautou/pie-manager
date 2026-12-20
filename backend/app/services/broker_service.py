# SPDX-License-Identifier: AGPL-3.0-or-later
"""Brokers: CRUD, the portfolios they are linked to (accounts), their cash wallets and their
default fee products.

`app/api/routers/brokers.py` keeps parameter parsing, fetch-or-404, the transaction boundary
(commit/refresh) and the response schema; everything that reads or writes the database lives
here. The request schemas BrokerCreate/BrokerUpdate live here too, since the create and update
logic consume them (same reason as TransactionCreate in transaction_schemas.py)."""
from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel, ValidationInfo, field_validator
from pydantic_core import PydanticCustomError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models import AccountCashBalance, Broker, PortfolioAccount, Product, Transaction
from app.services.cash_service import (
    ZERO_BALANCE_TOLERANCE, broker_wallets, check_wallets_change, ensure_cash_products,
)


def _currency_code(v: str) -> str:
    code = v.strip().upper()
    if len(code) != 3 or not code.isalpha():
        raise PydanticCustomError("broker.invalid_currency", "'{value}' is not a 3-letter currency code", {"value": v})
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
    """A new broker with every setting its popup edits; the trading settings default to the
    model's own defaults."""
    name: str
    currency: str = "EUR"
    # Currencies held in cash besides the main one (issue #186)
    cash_currencies: Optional[list[str]] = None
    color: Optional[str] = None
    is_cto: bool = False
    portfolio_ids: list[int] = []
    commission_schedule: Optional[list[Any]] = None
    commission_sale_rate: float = 0.0
    include_fees_in_cump: bool = True
    allowed_tickers: Optional[list[str]] = None
    default_fee_tickers: Optional[list[str]] = None
    monthly_free_eur: Optional[float] = None
    above_monthly_rate: float = 0.0
    weekend_rate: Optional[float] = None

    @field_validator("currency")
    @classmethod
    def _check_currency(cls, v: str) -> str:
        return _currency_code(v)

    @field_validator("cash_currencies")
    @classmethod
    def _check_cash_currencies(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        return _currency_list(v)


class BrokerUpdate(BaseModel):
    """The fields of a broker's popup that changed, saved together in one transaction: an
    omitted field stays as it is (exclude_unset), so null and absent differ for the nullable
    ones (cash_currencies, color, allowed_tickers, default_fee_tickers, monthly_free_eur,
    weekend_rate)."""
    name: Optional[str] = None
    currency: Optional[str] = None
    cash_currencies: Optional[list[str]] = None
    color: Optional[str] = None
    is_cto: Optional[bool] = None
    portfolio_ids: Optional[list[int]] = None
    commission_schedule: Optional[list[Any]] = None
    commission_sale_rate: Optional[float] = None
    include_fees_in_cump: Optional[bool] = None
    allowed_tickers: Optional[list[str]] = None
    default_fee_tickers: Optional[list[str]] = None
    monthly_free_eur: Optional[float] = None
    above_monthly_rate: Optional[float] = None
    weekend_rate: Optional[float] = None

    @field_validator("currency")
    @classmethod
    def _currency_not_null(cls, v: Optional[str]) -> str:
        if v is None:
            raise PydanticCustomError("broker.currency_required", "currency cannot be null")
        return _currency_code(v)

    @field_validator("cash_currencies")
    @classmethod
    def _check_cash_currencies(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        return _currency_list(v)

    @field_validator(
        "name", "is_cto", "portfolio_ids", "commission_schedule", "commission_sale_rate",
        "include_fees_in_cump", "above_monthly_rate",
    )
    @classmethod
    def _not_null(cls, v: Any, info: ValidationInfo) -> Any:
        # Omitting one of these leaves it unchanged; an explicit null would hit a NOT NULL
        # column (or mean nothing, for portfolio_ids), so reject it as a 422, not a 500.
        if v is None:
            raise PydanticCustomError("broker.value_required", "{field} cannot be null", {"field": info.field_name})
        return v


async def list_brokers(db: AsyncSession, portfolio_id: Optional[int] = None) -> list[Broker]:
    """Every broker, or only those linked to `portfolio_id`, by id."""
    if portfolio_id is not None:
        stmt = (
            select(Broker)
            .join(PortfolioAccount, PortfolioAccount.broker_id == Broker.id)
            .where(PortfolioAccount.portfolio_id == portfolio_id)
            .order_by(Broker.id)
        )
    else:
        stmt = select(Broker).order_by(Broker.id)
    return list((await db.execute(stmt)).scalars().all())


async def get_broker(db: AsyncSession, broker_id: int) -> Optional[Broker]:
    return (await db.execute(select(Broker).where(Broker.id == broker_id))).scalar_one_or_none()


async def broker_portfolio_ids(db: AsyncSession, broker_id: int) -> list[int]:
    """Ids of the portfolios the broker holds an account in."""
    rows = await db.execute(
        select(PortfolioAccount.portfolio_id).where(PortfolioAccount.broker_id == broker_id)
    )
    return [r[0] for r in rows.all()]


async def create_broker(db: AsyncSession, body: BrokerCreate) -> Broker:
    """Creates the broker with its settings, its accounts in `body.portfolio_ids`, and the cash
    product of each non-EUR wallet. Flushes only: the router commits."""
    broker = Broker(**body.model_dump(exclude={"portfolio_ids", "cash_currencies", "default_fee_tickers"}))
    broker.cash_currencies = _normalized_wallets(body.currency, body.cash_currencies)
    await set_default_fee_tickers(db, broker, body.default_fee_tickers)
    db.add(broker)
    await db.flush()
    for pid in body.portfolio_ids:
        db.add(PortfolioAccount(portfolio_id=pid, broker_id=broker.id))
    await ensure_cash_products(db, [c for c in broker_wallets(broker) if c != "EUR"])
    return broker


async def _check_account_removable(db: AsyncSession, link: PortfolioAccount) -> None:
    """Refuses (400) to drop an account a transaction still records, or one of whose wallets
    still holds cash: dropping the link would delete them (cascade)."""
    count = (await db.execute(select(func.count()).select_from(Transaction).where(
        Transaction.portfolio_id == link.portfolio_id, Transaction.account_id == link.broker_id,
    ))).scalar_one()
    if count > 0:
        raise ApiError(
            400, "broker.account_has_transactions",
            "This broker's account in the portfolio still has {count} transaction(s): it can't be removed",
            count=count,
        )
    wallet = (await db.execute(select(AccountCashBalance).where(
        AccountCashBalance.portfolio_id == link.portfolio_id,
        AccountCashBalance.broker_id == link.broker_id,
        func.abs(AccountCashBalance.balance) >= ZERO_BALANCE_TOLERANCE,
    ).order_by(AccountCashBalance.currency).limit(1))).scalar_one_or_none()
    if wallet is not None:
        raise ApiError(
            400, "broker.account_has_cash",
            "This broker's account in the portfolio still holds {balance} {currency}: bring it to zero before removing it",
            balance=round(wallet.balance, 2), currency=wallet.currency,
        )


async def set_broker_portfolios(db: AsyncSession, broker_id: int, portfolio_ids: list[int]) -> None:
    """Links the broker to exactly these portfolios. Only the links that change are touched:
    dropping a portfolio deletes its account and, by cascade, the account's cash wallets, so
    an unchanged link must never be deleted and re-created (issue #186), and an account still
    in use can't be dropped (_check_account_removable)."""
    existing = await db.execute(
        select(PortfolioAccount).where(PortfolioAccount.broker_id == broker_id)
    )
    wanted = set(portfolio_ids)
    linked = set()
    for link in existing.scalars().all():
        linked.add(link.portfolio_id)
        if link.portfolio_id not in wanted:
            await _check_account_removable(db, link)
            await db.delete(link)
    for pid in sorted(wanted - linked):
        db.add(PortfolioAccount(portfolio_id=pid, broker_id=broker_id))


async def update_broker(db: AsyncSession, broker: Broker, body: BrokerUpdate) -> None:
    """Applies the fields sent, all or nothing (the router commits once): a change of wallets
    (main currency or other currencies) goes through cash_service.check_wallets_change, the
    default fee products through set_default_fee_tickers and the portfolios through
    set_broker_portfolios, any of which refuses (400) and leaves the broker unsaved."""
    updates = body.model_dump(exclude_unset=True)
    if "currency" in updates or "cash_currencies" in updates:
        currency = updates.pop("currency", broker.currency)
        cash_currencies = _normalized_wallets(
            currency, updates.pop("cash_currencies", broker.cash_currencies),
        )
        await check_wallets_change(db, broker, [currency, *(cash_currencies or [])])
        broker.currency = currency
        broker.cash_currencies = cash_currencies
    if "default_fee_tickers" in updates:
        await set_default_fee_tickers(db, broker, updates.pop("default_fee_tickers"))
    if "portfolio_ids" in updates:
        await set_broker_portfolios(db, broker.id, updates.pop("portfolio_ids"))
    for field, value in updates.items():
        setattr(broker, field, value)


async def delete_broker(db: AsyncSession, broker: Broker) -> None:
    """Deletes the broker, refused (400) while transactions are still linked to it."""
    count = (await db.execute(
        select(func.count()).select_from(Transaction).where(Transaction.account_id == broker.id)
    )).scalar_one()
    if count > 0:
        raise ApiError(
            400, "broker.has_transactions",
            "Cannot delete: {count} transaction(s) are linked to this broker.", count=count,
        )
    await db.delete(broker)


async def set_default_fee_tickers(db: AsyncSession, broker: Broker, tickers: Optional[list[str]]) -> None:
    """Fee products pre-filled as linked fee lines when a trade is entered on this broker
    (issue #173). Each must be an existing fee product; an empty list is stored as None
    (no setting, the transaction form keeps its default lines)."""
    tickers = tickers or []
    if tickers:
        known = set((await db.execute(
            select(Product.ticker).where(Product.ticker.in_(tickers), Product.category == "Frais")
        )).scalars().all())
        unknown = [t for t in tickers if t not in known]
        if unknown:
            raise ApiError(400, "broker.unknown_fee_products", "Unknown fee product(s): {tickers}", tickers=", ".join(unknown))
    broker.default_fee_tickers = tickers or None
