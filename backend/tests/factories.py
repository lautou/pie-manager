# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Small keyword-argument factories that insert ORM rows straight through the test session.

Each one adds its row(s) and calls `db.flush()` (never `commit()`, see CLAUDE.md), so the
row has its id and is visible to the code under test, and the per-test rollback in
`conftest.py` still undoes it. Scenario-specific setups build on these; a helper that only
one test file needs stays in that file.
"""
from datetime import date

from app.models.account_cash_balance import AccountCashBalance
from app.models.broker import Broker
from app.models.pool import Pool, PoolProduct
from app.models.portfolio import Portfolio
from app.models.portfolio_account import PortfolioAccount
from app.models.product import Product
from app.models.snapshot import DailyPoolSnapshot, DailySnapshot, MonthlySnapshot
from app.models.transaction import Transaction


async def add_portfolio(db, name: str) -> Portfolio:
    portfolio = Portfolio(name=name)
    db.add(portfolio)
    await db.flush()
    return portfolio


async def add_broker_account(
    db,
    portfolio_id: int,
    name: str = "Degiro",
    currency: str = "EUR",
    *,
    wallets: dict[str, float] | None = None,
    **broker_fields,
) -> Broker:
    """A broker and its account (PortfolioAccount) in `portfolio_id`.

    `wallets` maps a currency to the account's cash balance in it (no wallet row when
    omitted); `broker_fields` go to the Broker (`cash_currencies`, `is_cto`...)."""
    broker = Broker(name=name, currency=currency, **broker_fields)
    db.add(broker)
    await db.flush()
    account = PortfolioAccount(portfolio_id=portfolio_id, broker_id=broker.id)
    if wallets is not None:
        account.cash_balances = [AccountCashBalance(currency=c, balance=b) for c, b in wallets.items()]
    db.add(account)
    await db.flush()
    return broker


async def ensure_product(
    db,
    ticker: str,
    name: str | None = None,
    category: str = "Actif",
    currency: str = "EUR",
    instrument_type: str | None = None,
    fee_type: str | None = None,
) -> Product:
    """The product `ticker`, created with these fields unless it already exists."""
    product = await db.get(Product, ticker)
    if product is None:
        product = Product(ticker=ticker, name=name or ticker, category=category, currency=currency,
                          instrument_type=instrument_type, fee_type=fee_type)
        db.add(product)
        await db.flush()
    return product


async def add_pool(
    db,
    portfolio_id: int,
    name: str = "Pool",
    strategy: str = "Offensive",
    target_pct: float = 0.25,
    is_active: bool = True,
    tickers: tuple[str, ...] | list[str] = (),
) -> Pool:
    """A pool holding `tickers` (each product must already exist)."""
    pool = Pool(portfolio_id=portfolio_id, name=name, strategy=strategy,
                target_pct=target_pct, is_active=is_active)
    db.add(pool)
    await db.flush()
    for ticker in tickers:
        db.add(PoolProduct(pool_id=pool.id, ticker=ticker))
    if tickers:
        await db.flush()
    return pool


def make_transaction(
    portfolio_id: int,
    account_id: int,
    ticker: str,
    quantity: float,
    unit_price: float,
    day: date,
    *,
    type: str = "Actif",
    currency: str = "EUR",
    exchange_rate: float = 1.0,
    total: float | None = None,
    **fields,
) -> Transaction:
    """An unsaved Transaction row (add it yourself). Its native total defaults to
    `quantity * unit_price` (so a buy, quantity < 0, is negative); the EUR amounts are
    the native ones times `exchange_rate`. `fields` sets any other column."""
    total_amount = quantity * unit_price if total is None else total
    return Transaction(
        portfolio_id=portfolio_id, account_id=account_id, date=day, type=type, ticker=ticker,
        currency=currency, exchange_rate=exchange_rate,
        quantity=quantity, unit_price=unit_price, unit_price_eur=unit_price * exchange_rate,
        total_amount=total_amount, total_amount_eur=total_amount * exchange_rate,
        **fields,
    )


async def add_daily_snapshot(
    db,
    portfolio_id: int,
    day: date,
    total: float,
    offensive: float = 0,
    defensive: float = 0,
    cash: float | None = None,
    pool_values: dict[int, float] | None = None,
) -> DailySnapshot:
    """A daily snapshot, with one DailyPoolSnapshot per `pool_values` entry (pool id -> EUR)."""
    snap = DailySnapshot(portfolio_id=portfolio_id, date=day, total_eur=total,
                         offensive_eur=offensive, defensive_eur=defensive, cash_eur=cash)
    db.add(snap)
    await db.flush()
    if pool_values:
        for pool_id, value in pool_values.items():
            db.add(DailyPoolSnapshot(daily_snapshot_id=snap.id, pool_id=pool_id, value_eur=value))
        await db.flush()
    return snap


async def add_monthly_snapshot(
    db, portfolio_id: int, day: date, total: float, index: float = 100.0,
) -> MonthlySnapshot:
    """A monthly snapshot fully offensive, with no contribution nor performance."""
    snap = MonthlySnapshot(
        portfolio_id=portfolio_id, date=day, total_eur=total,
        offensive_eur=total, defensive_eur=0,
        contributions_eur=0, performance_pct=0, performance_index=index,
    )
    db.add(snap)
    await db.flush()
    return snap
