# SPDX-License-Identifier: AGPL-3.0-or-later
"""Per-account summary of a portfolio (Comptes page): cash wallets, priced positions, totals."""
from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AssetPrice, Broker, PortfolioAccount, Product, Transaction
from app.services.cash_service import account_wallets, broker_wallets, cash_ticker_clause
from app.services.price_service import (
    get_forex_position_adjustments, get_latest_price_rows, get_spot_rates, held_quantity,
    position_value_eur, r2, to_eur,
)


async def _positions_by_account(db: AsyncSession, portfolio_id: int) -> dict[int, dict[str, float]]:
    """{account_id: {ticker: quantity}} excluding cash products, with each forex position
    adjusted for the fees paid in, and income credited in, its currency on that same account
    (never another account's). Zero-sum tickers survive until the adjustment: a forex position
    whose Actif rows net to zero can still be held thanks to its income."""
    qty_result = await db.execute(
        select(Transaction.account_id, Transaction.ticker, func.sum(Transaction.quantity).label("qty"))
        .where(
            Transaction.portfolio_id == portfolio_id,
            Transaction.type == "Actif",
            ~cash_ticker_clause(Transaction.ticker),
        )
        .group_by(Transaction.account_id, Transaction.ticker)
    )
    positions: dict[int, dict[str, float]] = {}
    for row in qty_result.all():
        positions.setdefault(row.account_id, {})[row.ticker] = float(row.qty)

    all_tickers_seen = {t for tickers in positions.values() for t in tickers}
    zero_sum = {(a, t) for a, tickers in positions.items() for t, q in tickers.items() if q == 0}
    adjustments = await get_forex_position_adjustments(
        db, portfolio_id, list(all_tickers_seen), group_by_account=True,
    )
    for (account_id, ticker), adj in adjustments.items():
        if adj:
            positions[account_id][ticker] = max(0.0, positions[account_id][ticker] + adj)
    for account_id, ticker in zero_sum:
        if positions[account_id][ticker] == 0:
            del positions[account_id][ticker]
    return positions


async def _wallets_by_broker(db: AsyncSession, portfolio_id: int) -> dict[int, dict[str, float]]:
    """{broker_id: {currency: balance}} of the portfolio's stored cash wallets."""
    wallets_by_broker: dict[int, dict[str, float]] = {}
    for w in await account_wallets(db, portfolio_id):
        wallets_by_broker.setdefault(w.broker_id, {})[w.currency] = w.balance
    return wallets_by_broker


async def _product_meta(db: AsyncSession, tickers: set[str]) -> dict[str, tuple[str, str, str]]:
    """{ticker: (name, category, instrument_type)} of the given products."""
    products_result = await db.execute(
        select(Product.ticker, Product.name, Product.category, Product.instrument_type)
        .where(Product.ticker.in_(tickers))
    )
    return {r.ticker: (r.name, r.category, r.instrument_type) for r in products_result.all()}


def _cash_balances(
    broker: Broker, held_cash: dict[str, float], spot_rates: dict[str, float],
) -> list[dict[str, Any]]:
    """Every wallet the broker declares (at 0 until its first movement), valued in EUR."""
    return [
        {
            "currency": c, "balance": held_cash.get(c, 0.0),
            "balance_eur": r2(to_eur(held_cash.get(c, 0.0), c, spot_rates)),
        }
        for c in broker_wallets(broker)
    ]


def _position_rows(
    raw_positions: dict[str, float],
    product_meta: dict[str, tuple[str, str, str]],
    price_meta: dict[str, AssetPrice],
    spot_rates: dict[str, float],
) -> tuple[list[dict[str, Any]], float]:
    """One account's held positions at their latest price, sorted by product name, and their
    total value in EUR (summed in position order, before rounding)."""
    positions_out: list[dict[str, Any]] = []
    positions_value = 0.0

    for ticker, raw_qty in raw_positions.items():
        pname, category, instrument_type = product_meta.get(ticker, (ticker, "", ""))
        pm = price_meta.get(ticker)
        price = pm.price if pm else 0.0
        currency = pm.currency if pm else "EUR"
        held = held_quantity(raw_qty, instrument_type)
        if held == 0:
            continue
        value_eur = position_value_eur(held, to_eur(price, currency, spot_rates), instrument_type)
        positions_value += value_eur
        positions_out.append({
            "ticker": ticker,
            "product_name": pname,
            "category": category or None,
            "instrument_type": instrument_type or None,
            "quantity": round(held, 6),
            "last_price": round(price, 4),
            "last_price_date": pm.date if pm else None,
            "last_price_source": pm.source if pm else "unknown",
            "value_eur": r2(value_eur),
            "currency": currency,
        })

    positions_out.sort(key=lambda p: p["product_name"].lower())
    return positions_out, positions_value


def _account_entry(
    broker: Broker,
    cash_balances: list[dict[str, Any]],
    positions_out: list[dict[str, Any]],
    positions_value: float,
) -> dict[str, Any]:
    """One account's summary entry with its cash, positions and totals."""
    cash_balance = r2(sum(cb["balance_eur"] for cb in cash_balances))
    return {
        "id": broker.id,
        "name": broker.name,
        "currency": broker.currency,
        "cash_balance_eur": cash_balance,
        "cash_balances": cash_balances,
        "positions": positions_out,
        "positions_value_eur": r2(positions_value),
        "total_eur": r2(cash_balance + positions_value),
    }


async def build_accounts_summary(db: AsyncSession, portfolio_id: int) -> list[dict[str, Any]]:
    """One entry per account of the portfolio, ordered by broker id: every wallet the broker
    declares (at 0 until its first movement) valued in EUR at today's rate, the held positions
    at their latest price sorted by product name, and the totals."""
    broker_ids = list((await db.execute(
        select(PortfolioAccount.broker_id).where(PortfolioAccount.portfolio_id == portfolio_id)
    )).scalars().all())
    if not broker_ids:
        return []
    wallets_by_broker = await _wallets_by_broker(db, portfolio_id)

    brokers = (await db.execute(
        select(Broker).where(Broker.id.in_(broker_ids)).order_by(Broker.id)
    )).scalars().all()

    raw_positions = await _positions_by_account(db, portfolio_id)
    all_tickers: set[str] = set()
    for tickers in raw_positions.values():
        all_tickers.update(tickers.keys())

    product_meta = await _product_meta(db, all_tickers)
    price_meta = await get_latest_price_rows(db, list(all_tickers))
    spot_rates = await get_spot_rates(db)

    summaries = []
    for broker in brokers:
        cash_balances = _cash_balances(broker, wallets_by_broker.get(broker.id, {}), spot_rates)
        positions_out, positions_value = _position_rows(
            raw_positions.get(broker.id, {}), product_meta, price_meta, spot_rates,
        )
        summaries.append(_account_entry(broker, cash_balances, positions_out, positions_value))
    return summaries
