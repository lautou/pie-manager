# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from datetime import date
from typing import Optional

from app.models import Transaction, Product
from app.services.cash_service import account_wallets, cash_ticker_clause, wallets_value_eur
from app.services.price_service import to_eur, r2, held_quantity, get_forex_position_adjustments, get_spot_rates


def _holdings_filters(portfolio_id: int, as_of: Optional[date]) -> list:
    """A portfolio's Actif rows, up to and including `as_of` when given."""
    where_clauses = [
        Transaction.portfolio_id == portfolio_id,
        Transaction.type == "Actif",
    ]
    if as_of is not None:
        where_clauses.append(Transaction.date <= as_of)
    return where_clauses


async def _summed_holdings(db: AsyncSession, where_clauses: list) -> tuple[dict[str, float], list[str]]:
    """({ticker: units_held} for every positive non-cash position summed portfolio-wide, every
    Cash-instrument ticker seen, held or not)."""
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
    return holdings, cash_tickers


async def _forex_positions_by_broker(
    db: AsyncSession,
    portfolio_id: int,
    where_clauses: list,
    cash_tickers: list[str],
    as_of: Optional[date],
) -> dict[str, float]:
    """{forex ticker: units held}, each broker's position adjusted and clamped at 0 on its own,
    then summed across brokers. Only tickers with a fee or income adjustment are returned."""
    # Forex positions (JPYEUR=X...) are rebuilt broker by broker, then summed: fees paid in,
    # and income credited in, that currency adjust the position *at the same broker* only
    # (issue #173) — a tax withheld in USD at one broker must never reduce a USD position held
    # at another, and one broker's small negative residue no longer offsets another's
    # position. Example: FRAIS.COURTAGE.JPY (type=Frais, currency=JPY, total_amount=-165)
    # reduces the JPYEUR=X position at its broker — quantity=-1 in fee rows is the number of
    # fee events, not JPY units; interest booked as a Revenu row on JPYEUR=X raises it. Every
    # Cash ticker is passed, not only the held ones: a position whose Actif rows net to zero
    # or below can still be held thanks to its income.
    adjustments = await get_forex_position_adjustments(
        db, portfolio_id, cash_tickers, as_of, group_by_account=True,
    )
    forex_tickers = {ticker for _, ticker in adjustments}
    if not forex_tickers:
        return {}
    per_account = await db.execute(
        select(Transaction.account_id, Transaction.ticker, func.sum(Transaction.quantity).label("qty"))
        .where(*where_clauses, Transaction.ticker.in_(forex_tickers))
        .group_by(Transaction.account_id, Transaction.ticker)
    )
    totals = dict.fromkeys(forex_tickers, 0.0)
    for row in per_account.all():
        adj = adjustments.get((row.account_id, row.ticker), 0.0)
        totals[row.ticker] += held_quantity(float(row.qty or 0) + adj, "Cash")
    return totals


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
    where_clauses = _holdings_filters(portfolio_id, as_of)
    holdings, cash_tickers = await _summed_holdings(db, where_clauses)
    if cash_tickers:
        forex_totals = await _forex_positions_by_broker(db, portfolio_id, where_clauses, cash_tickers, as_of)
        for ticker, total in forex_totals.items():
            if ticker in holdings or total > 0:
                holdings[ticker] = total
    return holdings


async def get_liquidity_eur(db: AsyncSession, portfolio_id: int) -> float:
    """Total cash across the portfolio's accounts: every wallet (account_cash_balances) valued
    at today's rate (issue #186). Never a sum of LIQUIDITE transactions: that sums every
    deposit without the cash spent on assets since."""
    wallets = await account_wallets(db, portfolio_id)
    if not wallets:
        return 0.0
    return r2(wallets_value_eur(wallets, await get_spot_rates(db)))


async def get_cash_by_currency(db: AsyncSession, portfolio_id: int) -> list[dict]:
    """The portfolio's cash summed per currency across its accounts, each with its value at
    today's rate: [{currency, balance, balance_eur}], EUR first, then alphabetical."""
    totals: dict[str, float] = {}
    for w in await account_wallets(db, portfolio_id):
        totals[w.currency] = totals.get(w.currency, 0.0) + w.balance
    if not totals:
        return []
    spot_rates = await get_spot_rates(db)
    return [
        {"currency": c, "balance": r2(b), "balance_eur": r2(to_eur(b, c, spot_rates))}
        for c, b in sorted(totals.items(), key=lambda item: (item[0] != "EUR", item[0]))
    ]
