# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from datetime import date
from typing import Optional

from app.models import AssetPrice, Transaction, Product
from app.services.cash_service import account_wallets, cash_ticker_clause, wallets_value_eur
from app.services.price_service import _to_eur, r2, held_quantity, get_forex_position_adjustments


async def get_holdings(
    db: AsyncSession,
    portfolio_id: int,
    as_of: Optional[date] = None,
) -> dict[str, float]:
    """
    Returns {ticker: units_held} as positive numbers.

    Convention:
      - Forex positions (JPYEUR=X...): positive qty = you hold it
      - Stock/ETF products: negative qty = you bought/hold it

    Cash products (LIQUIDITE.*) are left out: an account's cash is its wallets
    (account_cash_balances, see cash_service), never the sum of its deposit rows.

    Args:
        as_of: If provided, only transactions up to and including this date are
               considered.  If None, all transactions are included (latest state).
    """
    where_clauses = [
        Transaction.portfolio_id == portfolio_id,
        Transaction.type == "Actif",
    ]
    if as_of is not None:
        where_clauses.append(Transaction.date <= as_of)

    result = await db.execute(
        select(Transaction.ticker, func.sum(Transaction.quantity).label("qty"))
        .join(Product, Transaction.ticker == Product.ticker)
        .add_columns(Product.instrument_type)
        .where(*where_clauses, ~cash_ticker_clause(Transaction.ticker))
        .group_by(Transaction.ticker, Product.instrument_type)
    )
    cash_tickers: list[str] = []
    holdings: dict[str, float] = {}
    for row in result.all():
        ticker, qty, instrument_type = row.ticker, float(row.qty or 0), row.instrument_type
        if instrument_type == "Cash":
            cash_tickers.append(ticker)
        held = held_quantity(qty, instrument_type)
        if held > 0:
            holdings[ticker] = held

    # Forex positions (JPYEUR=X...) are rebuilt broker by broker, then summed: fees paid in,
    # and income credited in, that currency adjust the position *at the same broker* only
    # (issue #173) — a tax withheld in USD at one broker must never reduce a USD position held
    # at another, and one broker's small negative residue no longer offsets another's
    # position. Example: FRAIS.COURTAGE.JPY (type=Frais, currency=JPY, total_amount=-165)
    # reduces the JPYEUR=X position at its broker — quantity=-1 in fee rows is the number of
    # fee events, not JPY units; interest booked as a Revenu row on JPYEUR=X raises it. Every
    # Cash ticker is passed, not only the held ones: a position whose Actif rows net to zero
    # or below can still be held thanks to its income.
    if cash_tickers:
        adjustments = await get_forex_position_adjustments(
            db, portfolio_id, cash_tickers, as_of, group_by_account=True,
        )
        forex_tickers = {ticker for _, ticker in adjustments}
        if forex_tickers:
            per_account = await db.execute(
                select(Transaction.account_id, Transaction.ticker, func.sum(Transaction.quantity).label("qty"))
                .where(*where_clauses, Transaction.ticker.in_(forex_tickers))
                .group_by(Transaction.account_id, Transaction.ticker)
            )
            totals = dict.fromkeys(forex_tickers, 0.0)
            for row in per_account.all():
                adj = adjustments.get((row.account_id, row.ticker), 0.0)
                totals[row.ticker] += held_quantity(float(row.qty or 0) + adj, "Cash")
            for ticker, total in totals.items():
                if ticker in holdings or total > 0:
                    holdings[ticker] = total

    return holdings


async def _get_latest_prices(
    db: AsyncSession, tickers: list[str]
) -> dict[str, tuple[float, str]]:
    """Returns {ticker: (price, currency)} for the latest known price of each ticker."""
    if not tickers:
        return {}
    subq = (
        select(AssetPrice.ticker, func.max(AssetPrice.date).label("max_date"))
        .where(AssetPrice.ticker.in_(tickers))
        .group_by(AssetPrice.ticker)
        .subquery()
    )
    result = await db.execute(
        select(AssetPrice).join(
            subq,
            (AssetPrice.ticker == subq.c.ticker) & (AssetPrice.date == subq.c.max_date),
        )
    )
    return {row.ticker: (row.price, row.currency) for row in result.scalars().all()}


async def _get_latest_price_rows(
    db: AsyncSession, tickers: list[str], as_of: Optional[date] = None
) -> dict[str, AssetPrice]:
    """Returns {ticker: AssetPrice} for the latest known price row of each ticker, or the
    latest at or before `as_of` when given. Like _get_latest_prices, but keeps the full row
    (date, source included) for callers that need that metadata too, instead of re-querying it
    separately."""
    if not tickers:
        return {}
    where_clauses = [AssetPrice.ticker.in_(tickers)]
    if as_of is not None:
        where_clauses.append(AssetPrice.date <= as_of)
    subq = (
        select(AssetPrice.ticker, func.max(AssetPrice.date).label("max_date"))
        .where(*where_clauses)
        .group_by(AssetPrice.ticker)
        .subquery()
    )
    result = await db.execute(
        select(AssetPrice).join(
            subq,
            (AssetPrice.ticker == subq.c.ticker) & (AssetPrice.date == subq.c.max_date),
        )
    )
    return {row.ticker: row for row in result.scalars().all()}


async def _get_spot_rates(db: AsyncSession, as_of: Optional[date] = None) -> dict[str, float]:
    """Returns {ticker: rate} for all forex tickers (e.g. GBPEUR=X) — the latest known rate,
    or the latest at or before `as_of` when given. The single shared implementation of
    "latest FX rate [at or before a date]" in this app — previously duplicated a 2nd time in
    snapshot_service.py using a different SQL strategy (DISTINCT ON) for the exact same
    result, a real drift risk if one copy were ever fixed without the other."""
    where_clauses = [AssetPrice.ticker.like("%EUR=X")]
    if as_of is not None:
        where_clauses.append(AssetPrice.date <= as_of)
    subq = (
        select(AssetPrice.ticker, func.max(AssetPrice.date).label("max_date"))
        .where(*where_clauses)
        .group_by(AssetPrice.ticker)
        .subquery()
    )
    result = await db.execute(
        select(AssetPrice).join(
            subq,
            (AssetPrice.ticker == subq.c.ticker) & (AssetPrice.date == subq.c.max_date),
        )
    )
    return {row.ticker: row.price for row in result.scalars().all()}


async def _get_latest_holdings(db: AsyncSession, portfolio_id: int) -> dict[str, float]:
    """Convenience wrapper — delegates to get_holdings(as_of=None)."""
    return await get_holdings(db, portfolio_id)


async def _get_liquidity_eur(db: AsyncSession, portfolio_id: int) -> float:
    """Total cash across the portfolio's accounts: every wallet (account_cash_balances) valued
    at today's rate (issue #186). Never a sum of LIQUIDITE transactions: that sums every
    deposit without the cash spent on assets since."""
    wallets = await account_wallets(db, portfolio_id)
    if not wallets:
        return 0.0
    return r2(wallets_value_eur(wallets, await _get_spot_rates(db)))


async def get_cash_by_currency(db: AsyncSession, portfolio_id: int) -> list[dict]:
    """The portfolio's cash summed per currency across its accounts, each with its value at
    today's rate: [{currency, balance, balance_eur}], EUR first, then alphabetical."""
    totals: dict[str, float] = {}
    for w in await account_wallets(db, portfolio_id):
        totals[w.currency] = totals.get(w.currency, 0.0) + w.balance
    if not totals:
        return []
    spot_rates = await _get_spot_rates(db)
    return [
        {"currency": c, "balance": r2(b), "balance_eur": r2(_to_eur(b, c, spot_rates))}
        for c, b in sorted(totals.items(), key=lambda item: (item[0] != "EUR", item[0]))
    ]
