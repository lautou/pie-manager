# SPDX-License-Identifier: AGPL-3.0-or-later
"""External flows: the money and assets that crossed the portfolio's boundary.

One definition shared by the whole-portfolio TWRR, the IRR and the monthly performance, so
the three never disagree on what a contribution is."""
from __future__ import annotations

from datetime import date
from typing import Optional

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.transaction import Transaction
from app.services.cash_service import cash_ticker_clause, forex_ticker_clause

GRANT_OPERATION = "Attribution"


def _flow_rows_clause():
    """LIQUIDITE.* rows (deposits +, withdrawals -, every currency), forex-position rows
    (XXXEUR=X Actif, a buy +) and share grants.

    A conversion from a wallet into a forex position is recorded as a LIQUIDITE withdrawal
    plus a forex buy of the same EUR amount: both sides are inside the portfolio (the position
    sits in a pool), so they cancel out instead of reading as money withdrawn. A forex move
    with no LIQUIDITE side does change the value tracked here, so it counts as a flow.

    A share grant (an Attribution, e.g. vested RSUs) brings shares in from outside: it is a
    contribution worth its recorded value, not a gain."""
    return and_(
        Transaction.type == "Actif",
        or_(
            cash_ticker_clause(Transaction.ticker),
            forex_ticker_clause(Transaction.ticker),
            Transaction.operation == GRANT_OPERATION,
        ),
    )


def _flow_amount():
    """A row's EUR inflow. A grant is recorded like a buy (a negative amount), so its sign
    flips; a grant recorded at a zero price contributes nothing."""
    return case(
        (Transaction.operation == GRANT_OPERATION, -Transaction.total_amount_eur),
        else_=Transaction.total_amount_eur,
    )


async def load_external_flows(
    db: AsyncSession,
    portfolio_id: int,
    after: Optional[date] = None,
    upto: Optional[date] = None,
) -> dict[date, float]:
    """{date: net EUR flow into the portfolio}, positive in, for the dates in (after, upto]
    (unbounded when None). Trades, income, fees and taxes stay inside the portfolio."""
    conditions = [Transaction.portfolio_id == portfolio_id, _flow_rows_clause()]
    if after is not None:
        conditions.append(Transaction.date > after)
    if upto is not None:
        conditions.append(Transaction.date <= upto)
    result = await db.execute(
        select(Transaction.date, func.sum(_flow_amount()))
        .where(*conditions)
        .group_by(Transaction.date)
    )
    return {dt: float(amount or 0.0) for dt, amount in result.all()}
