# SPDX-License-Identifier: AGPL-3.0-or-later
"""A small, fictional demo portfolio mirroring this install's own structure (same brokers, an
Offensive/Defensive pool pair, one example asset per instrument category already in the
catalogue, each with a small realistic transaction sample). On a fresh install, with neither,
it brings its own broker and two well-known example tickers. It lets a user explore the app
without entering real data. Every transaction goes through create_transaction_core, like any
real one.
"""
from __future__ import annotations

from datetime import date as Date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Portfolio, Broker, PortfolioAccount, Pool, PoolProduct, Product
from app.models.price import AssetPrice
from app.services.cash_service import cash_ticker
from app.services.transaction_service import FeeLine, TransactionCreate, create_transaction_core

CASH_TICKER = cash_ticker("EUR")
DEMO_DEPOSIT_EUR = 10_000.0
DEMO_PURCHASE_TARGET_EUR = 3_000.0
# Or physique's own convention (see the root CLAUDE.md's "Transaction conventions"): quantity
# is always 1 (one purchase lot) and unit_price carries the *total* value, not a per-unit price.
DEMO_OR_PHYSIQUE_LOT_EUR = 500.0
# The demo's history starts this many days ago: the snapshot recompute starts there.
DEMO_HISTORY_DAYS = 120
# A fresh install has no broker and no investment product, which left the demo empty. It then
# gets this broker, and these real tickers (a fictional one would fail the Yahoo price sync
# every 15 minutes), which the price sync values like any other product.
DEMO_BROKER_NAME = "Courtier Démo"
DEMO_BROKER_SCHEDULE = [{"type": "flat", "up_to": None, "value": 2.0}]
DEMO_EXAMPLE_PRODUCTS = (
    ("IWDA.AS", "iShares Core MSCI World UCITS ETF", "ETF"),
    ("AIR.PA", "Airbus", "Action"),
)


async def _unique_demo_name(db: AsyncSession) -> str:
    """"Démo" first, then "Démo (2)", "Démo (3)"... so the generator is safely re-runnable."""
    base_name = "Démo"
    name = base_name
    suffix = 2
    while (await db.execute(select(Portfolio).where(Portfolio.name == name))).scalar_one_or_none():
        name = f"{base_name} ({suffix})"
        suffix += 1
    return name


async def _get_or_create_product(db: AsyncSession, ticker: str, name: str, category: str, **fields) -> None:
    """Creates a product the demo needs when the catalogue lacks it. No migration seeds
    LIQUIDITE.EURO, FRAIS.COURTAGE.EUR or any investment product: a fresh install only gets
    them when the user creates one, yet the demo's transactions need them first."""
    existing = await db.execute(select(Product).where(Product.ticker == ticker))
    if existing.scalar_one_or_none() is None:
        db.add(Product(ticker=ticker, name=name, category=category, **fields))
        await db.flush()


async def _pick_example_products(db: AsyncSession) -> list[Product]:
    """One already-existing EUR product per instrument_type present in this install's own
    catalogue (excluding Cash, which is funding plumbing, not an investment example) — reusing
    real tickers means they already have real Yahoo-synced price history, so the demo
    portfolio's valuation/PV is genuinely functional instead of showing "prix inconnu". EUR
    only: the demo trades at exchange_rate 1.0, on the EUR deposit."""
    eur_investments = (
        Product.category == "Actif", Product.currency == "EUR", Product.instrument_type.isnot(None),
        Product.instrument_type != "Cash",
    )
    types = await db.execute(select(Product.instrument_type).where(*eur_investments).distinct())
    products: list[Product] = []
    for (instrument_type,) in types.all():
        row = await db.execute(
            select(Product)
            .where(*eur_investments, Product.instrument_type == instrument_type)
            .order_by(Product.ticker)
            .limit(1)
        )
        products.append(row.scalar_one())
    return products


async def _demo_brokers(db: AsyncSession) -> list[Broker]:
    """Every broker of this install, or a new fictional one when there is none."""
    brokers = (await db.execute(select(Broker).order_by(Broker.id))).scalars().all()
    if brokers:
        return list(brokers)
    broker = Broker(name=DEMO_BROKER_NAME, currency="EUR", is_cto=True, commission_schedule=DEMO_BROKER_SCHEDULE)
    db.add(broker)
    await db.flush()
    return [broker]


async def _example_products(db: AsyncSession) -> list[Product]:
    """The catalogue's own examples (_pick_example_products), or DEMO_EXAMPLE_PRODUCTS when
    it holds no investment product yet."""
    if products := await _pick_example_products(db):
        return products
    for ticker, name, instrument_type in DEMO_EXAMPLE_PRODUCTS:
        await _get_or_create_product(db, ticker, name, "Actif", instrument_type=instrument_type, currency="EUR")
    return await _pick_example_products(db)


async def _latest_price(db: AsyncSession, ticker: str) -> float | None:
    row = await db.execute(
        select(AssetPrice.price).where(AssetPrice.ticker == ticker).order_by(AssetPrice.date.desc()).limit(1)
    )
    return row.scalar_one_or_none()


def _estimate_commission(broker: Broker, amount_eur: float) -> float:
    """Real per-broker tiered schedule already stored on Broker.commission_schedule — a list
    of {type: "flat"|"percent", up_to: float|None, value: float} tiers ordered by `up_to`
    ascending (None = last, uncapped tier). Confirmed shape against this install's own real
    brokers this session (e.g. Degiro: a single flat 3€ tier; IBKR: 3 amount-based tiers).
    Mirrors the intent of the frontend's commission.ts without duplicating its full surface —
    this only needs "estimate a fee for one seed trade", not the full manual-entry UI logic."""
    for tier in broker.commission_schedule or []:
        if tier["up_to"] is None or amount_eur <= tier["up_to"]:
            return round(amount_eur * tier["value"], 2) if tier["type"] == "percent" else round(tier["value"], 2)
    return 0.0


async def _seed_asset_transactions(
    db: AsyncSession, portfolio_id: int, broker: Broker, product: Product, with_sell: bool,
) -> None:
    """A small, fixed, deterministic sample per asset — not a rich history: 2 buys at
    different dates/prices (so CUMP/WACOP averaging is actually visible, unlike a single buy
    which trivially makes CUMP equal to that one price), and for the one designated
    `with_sell` asset, a partial sell afterward so the Capital Gains page's "Historique des
    cessions"/realized-PV feature has something real to show too, not just latent positions.
    Every linked courtage fee is estimated from the broker's own real schedule, same as any
    other transaction in this DB — a demo isn't exempt from looking realistic."""
    today = Date.today()

    if product.instrument_type == "Or physique":
        # Its own convention (root CLAUDE.md "Transaction conventions"): quantity is always
        # ±1 per lot, unit_price carries that lot's *total* value, never a per-unit price.
        for days_ago, lot_eur in ((90, DEMO_OR_PHYSIQUE_LOT_EUR), (45, DEMO_OR_PHYSIQUE_LOT_EUR * 0.7)):
            await create_transaction_core(TransactionCreate(
                portfolio_id=portfolio_id, account_id=broker.id, date=today - timedelta(days=days_ago),
                type="Actif", operation="Achat", ticker=product.ticker, currency=product.currency,
                exchange_rate=1.0, quantity=-1.0, unit_price=lot_eur,
                fees=[FeeLine(ticker="FRAIS.COURTAGE.EUR", amount=_estimate_commission(broker, lot_eur))],
            ), db)
        return

    latest_price = await _latest_price(db, product.ticker) or 100.0
    buy1_price, buy2_price = round(latest_price * 0.95, 4), round(latest_price * 0.98, 4)
    buy1_amount, buy2_amount = DEMO_PURCHASE_TARGET_EUR * 0.6, DEMO_PURCHASE_TARGET_EUR * 0.4
    buy1_qty = max(1.0, round(buy1_amount / buy1_price, 4))
    buy2_qty = max(1.0, round(buy2_amount / buy2_price, 4))

    for days_ago, qty, price in ((90, buy1_qty, buy1_price), (45, buy2_qty, buy2_price)):
        amount = qty * price
        await create_transaction_core(TransactionCreate(
            portfolio_id=portfolio_id, account_id=broker.id, date=today - timedelta(days=days_ago),
            type="Actif", operation="Achat", ticker=product.ticker, currency=product.currency,
            exchange_rate=1.0, quantity=-qty, unit_price=price,
            fees=[FeeLine(ticker="FRAIS.COURTAGE.EUR", amount=_estimate_commission(broker, amount))],
        ), db)

    if with_sell:
        sell_price = round(latest_price * 1.02, 4)
        sell_qty = round((buy1_qty + buy2_qty) * 0.3, 4)
        await create_transaction_core(TransactionCreate(
            portfolio_id=portfolio_id, account_id=broker.id, date=today - timedelta(days=15),
            type="Actif", operation="Vente", ticker=product.ticker, currency=product.currency,
            exchange_rate=1.0, quantity=sell_qty, unit_price=sell_price,
            fees=[FeeLine(ticker="FRAIS.COURTAGE.EUR", amount=_estimate_commission(broker, sell_qty * sell_price))],
        ), db)


async def build_demo_portfolio(db: AsyncSession) -> Portfolio:
    """Create the demo portfolio and its transactions without committing: the caller commits
    and triggers the snapshot recompute from DEMO_HISTORY_DAYS ago."""
    portfolio = Portfolio(name=await _unique_demo_name(db))
    db.add(portfolio)
    await db.flush()

    offensive = Pool(portfolio_id=portfolio.id, name="Offensif", strategy="Offensive", target_pct=0.6)
    defensive = Pool(portfolio_id=portfolio.id, name="Défensif", strategy="Defensive", target_pct=0.4)
    db.add_all([offensive, defensive])

    brokers = await _demo_brokers(db)
    for broker in brokers:
        db.add(PortfolioAccount(portfolio_id=portfolio.id, broker_id=broker.id))
    await db.flush()

    await _get_or_create_product(db, CASH_TICKER, "Liquidités EUR", "Actif", instrument_type="Cash", currency="EUR")
    await _get_or_create_product(db, "FRAIS.COURTAGE.EUR", "Frais de courtage EUR", "Frais", fee_type="Courtage")
    deposit_date = Date.today() - timedelta(days=DEMO_HISTORY_DAYS)
    for broker in brokers:
        await create_transaction_core(TransactionCreate(
            portfolio_id=portfolio.id, account_id=broker.id, date=deposit_date,
            # A deposit, recorded like a manual one: no Achat/Vente operation on cash.
            type="Actif", operation=None, ticker=CASH_TICKER, currency="EUR",
            exchange_rate=1.0, quantity=DEMO_DEPOSIT_EUR, unit_price=1.0,
        ), db)

    example_products = await _example_products(db)
    # The one example asset that also gets a partial sell, to demonstrate realized PV —
    # an ETF if one was picked (most realistic case for an active sale), else the first
    # non-physical-gold example (Or physique keeps its own lot-only seeding above).
    sell_idx = next(
        (i for i, p in enumerate(example_products) if p.instrument_type == "ETF"),
        next((i for i, p in enumerate(example_products) if p.instrument_type != "Or physique"), None),
    )
    for i, product in enumerate(example_products):
        broker = brokers[i % len(brokers)]
        pool = offensive if i % 2 == 0 else defensive
        await _seed_asset_transactions(db, portfolio.id, broker, product, with_sell=(i == sell_idx))
        db.add(PoolProduct(pool_id=pool.id, ticker=product.ticker))

    return portfolio
