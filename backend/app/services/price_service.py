# SPDX-License-Identifier: AGPL-3.0-or-later
import logging
from decimal import Decimal, ROUND_HALF_UP
from datetime import date
from typing import Optional

from sqlalchemy import func, or_, select
from sqlalchemy.orm import aliased
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.broker import Broker
from app.models.price import AssetPrice
from app.models.product import Product
from app.models.transaction import Transaction

logger = logging.getLogger(__name__)
# Currencies already reported as having no EUR rate, so the warning shows once per process
# rather than once per converted price.
_missing_rate_warned: set[str] = set()

# The forex rate tickers (GBPEUR=X...): each one's price is the EUR value of one unit.
_FX_TICKERS = AssetPrice.ticker.like("%EUR=X")


def r2(val: float) -> float:
    """Round to 2 decimal places using ROUND_HALF_UP (financial standard).

    Python's built-in round() uses banker's rounding (IEEE 754 half-to-even),
    which rounds 4052.625 → 4052.62 instead of 4052.63.
    This function always rounds .5 away from zero, as expected for monetary amounts.

    A float product can land just below a true half cent (3 x 20857.425 is
    62572.274999999994), so the value is first snapped to 9 decimals: noise far below
    a cent is dropped and the half cent still rounds up (62572.28).
    """
    return float(Decimal(str(round(val, 9))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _rate_currency(currency: str) -> str:
    """The currency whose EUR rate converts a price in `currency` (pence use the pound's)."""
    return "GBP" if currency == "GBp" else currency


async def get_active_tickers(db: AsyncSession) -> list[tuple[str, str]]:
    """Returns list of (ticker, currency) for non-manual, non-fee products, including the
    `<CUR>EUR=X` rate of every non-EUR currency a product is priced in or a broker holds cash
    in (issue #186): without it, to_eur leaves an amount in that currency unconverted.

    A rate with no product yet gets one (flushed, the caller commits): asset_prices rows
    reference products, so the price sync couldn't store it otherwise."""
    currencies = {_rate_currency(c) for c in (await db.execute(select(Product.currency).distinct())).scalars()}
    for main, extra in (await db.execute(select(Broker.currency, Broker.cash_currencies))).all():
        currencies.update([main, *(extra or [])])
    rate_tickers = {f"{c}EUR=X": c for c in currencies - {"EUR"}}
    existing = set((await db.execute(select(Product.ticker).where(Product.ticker.in_(rate_tickers)))).scalars())
    for ticker, currency in sorted(rate_tickers.items()):
        if ticker not in existing:
            db.add(Product(ticker=ticker, name=f"{currency}/EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db.flush()

    result = await db.execute(
        select(Product.ticker, Product.currency).where(
            Product.category != "Frais",
            or_(Product.instrument_type != "Or physique", Product.instrument_type.is_(None)),
        )
    )
    return [(ticker, currency) for ticker, currency in result.all()]


async def upsert_price(
    db: AsyncSession,
    ticker: str,
    date: date,
    price: float,
    currency: str,
    source: str = "yfinance",
) -> AssetPrice:
    """Inserts the price of `ticker` on `date`, or overwrites its price and source when one
    already exists. Returns the stored row."""
    stmt = insert(AssetPrice).values(
        ticker=ticker, date=date, price=price, currency=currency, source=source
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_asset_price_ticker_date",
        set_={"price": price, "source": source},
    ).returning(AssetPrice)
    # populate_existing: a row already in the session's identity map is refreshed with the
    # returned values instead of keeping its old price and source.
    result = await db.execute(stmt, execution_options={"populate_existing": True})
    return result.scalar_one()


async def list_prices(
    db: AsyncSession,
    ticker: Optional[str] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
) -> list[AssetPrice]:
    """Stored prices, optionally for one ticker and within date bounds, newest first.

    Same-date rows are ordered by ticker: sorting on the date alone leaves their order to the
    server, and PostgreSQL 19 returns them in a different order than 18 does."""
    stmt = select(AssetPrice)
    if ticker:
        stmt = stmt.where(AssetPrice.ticker == ticker)
    if date_from:
        stmt = stmt.where(AssetPrice.date >= date_from)
    if date_to:
        stmt = stmt.where(AssetPrice.date <= date_to)
    stmt = stmt.order_by(AssetPrice.date.desc(), AssetPrice.ticker)
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def get_price_on_date(
    db: AsyncSession, ticker: str, on_date: date
) -> tuple[float, str] | None:
    """Returns (price, currency) for the most recent price at or before on_date, or None."""
    result = await db.execute(
        select(AssetPrice.price, AssetPrice.currency)
        .where(AssetPrice.ticker == ticker, AssetPrice.date <= on_date)
        .order_by(AssetPrice.date.desc())
        .limit(1)
    )
    row = result.one_or_none()
    return (row.price, row.currency) if row else None


# Below this, a summed quantity is float noise from fractional rows, not a position: SUM() over
# a fully sold position can return -1.6e-15 or +1.6e-15 depending on the query plan's row order.
HELD_QTY_EPSILON = 1e-9


def held_quantity(raw_qty: float, instrument_type: str | None) -> float:
    """Convert a raw (signed) summed transaction quantity into a non-negative "units held"
    figure, per this app's sign convention: Cash instruments accumulate positive on deposit
    (raw_qty already means "held"), everything else accumulates negative on buy (so
    held = -raw_qty). A residue below HELD_QTY_EPSILON counts as nothing held."""
    held = raw_qty if instrument_type == "Cash" else -raw_qty
    return held if held > HELD_QTY_EPSILON else 0.0


def position_value_eur(held: float, price_eur: float, instrument_type: str | None) -> float:
    """EUR value of a position, from its held quantity (see held_quantity()) and its
    per-unit EUR price. Or physique's AssetPrice.price already stores the position's total
    value rather than a per-unit price (see CLAUDE.md's "Or physique instrument_type" rule),
    so it's returned as-is while still held, instead of being multiplied by held."""
    if instrument_type == "Or physique":
        return r2(price_eur) if held > 0 else 0.0
    return r2(held * price_eur)


async def _held_forex_rows(
    db: AsyncSession,
    portfolio_id: int,
    held_tickers: list[str],
    as_of: Optional[date],
    group_by_account: bool,
) -> list:
    """Distinct (account_id,) ticker, currency of the held Cash positions' non-EUR Actif rows."""
    ticker_clauses = [
        Transaction.portfolio_id == portfolio_id,
        Transaction.ticker.in_(held_tickers),
        Transaction.type == "Actif",
        Transaction.currency != "EUR",
    ]
    if as_of is not None:
        ticker_clauses.append(Transaction.date <= as_of)

    ticker_columns = [Transaction.ticker, Transaction.currency]
    if group_by_account:
        ticker_columns.insert(0, Transaction.account_id)

    return (await db.execute(
        select(*ticker_columns)
        .join(Product, Transaction.ticker == Product.ticker)
        .where(*ticker_clauses, Product.instrument_type == "Cash")
        .distinct()
    )).all()


def _adjustment_sum_query(
    portfolio_id: int,
    as_of: Optional[date],
    group_by_account: bool,
    type_: str,
    key_column,
    keys: list[str],
    *extra_clauses,
):
    """Sum of total_amount of one transaction type, grouped by (account_id,) key_column, currency."""
    clauses = [
        Transaction.portfolio_id == portfolio_id,
        Transaction.type == type_,
        key_column.in_(keys),
        *extra_clauses,
    ]
    if as_of is not None:
        clauses.append(Transaction.date <= as_of)
    group_by = [key_column, Transaction.currency]
    if group_by_account:
        group_by.insert(0, Transaction.account_id)
    return select(*group_by, func.sum(Transaction.total_amount).label("adj")) \
        .where(*clauses).group_by(*group_by)


def _not_linked_to_a_security():
    """A fee linked to a non-Cash parent (a commission on a share trade) never touches a forex
    position: it is already deducted from that trade's realized PV, and the trade itself
    never moves a forex position. Standalone fees and fees linked to a forex trade still do."""
    parent = aliased(Transaction)
    parent_product = aliased(Product)
    return or_(
        Transaction.linked_transaction_id.is_(None),
        select(parent.id)
        .join(parent_product, parent_product.ticker == parent.ticker)
        .where(parent.id == Transaction.linked_transaction_id, parent_product.instrument_type == "Cash")
        .exists(),
    )


def _adjustment_key(r, group_by_account: bool, *fields) -> tuple:
    prefix = (r.account_id,) if group_by_account else ()
    return prefix + tuple(getattr(r, f) for f in fields)


async def get_forex_position_adjustments(
    db: AsyncSession,
    portfolio_id: int,
    held_tickers: list[str],
    as_of: Optional[date] = None,
    group_by_account: bool = False,
) -> dict:
    """Returns the amount (in the position's own currency) to add to each held Cash/forex
    position, on top of its Actif quantity. Two kinds of row move a forex position without
    being Actif rows:

    - Fees paid in that position's currency — e.g. FRAIS.COURTAGE.JPY (type=Frais,
      currency=JPY, total_amount=-165) reduces the JPYEUR=X position; its quantity=-1 is a
      fee-event count, not JPY units, so total_amount carries the real deduction. A fee
      linked to a share trade is excluded (issue #173), see _not_linked_to_a_security.
    - Income booked on the forex ticker itself — e.g. interest credited in JPY (type=Revenu,
      ticker=JPYEUR=X, currency=JPY, total_amount=50) increases the JPYEUR=X position.

    Only Product.instrument_type == 'Cash' tickers are matched — a foreign-currency
    equity/ETF must never be adjusted just because its currency happens to match a fee's
    currency (that would subtract a EUR/USD/... fee amount from a *share count*), and a
    dividend booked on a share ticker never changes its share count.

    Returns {ticker: adjustment} normally, or {(account_id, ticker): adjustment} when
    group_by_account=True (fees and income are matched to the position in the *same*
    account, never pooled across accounts). Callers are responsible for applying the
    adjustment to their own holdings dict (each has a different shape/timing relative to
    held_quantity()) — this function only computes the amounts.
    """
    if not held_tickers:
        return {}

    ticker_rows = await _held_forex_rows(db, portfolio_id, held_tickers, as_of, group_by_account)
    if not ticker_rows:
        return {}

    fee_rows = (await db.execute(_adjustment_sum_query(
        portfolio_id, as_of, group_by_account,
        "Frais", Transaction.currency, list({r.currency for r in ticker_rows}), _not_linked_to_a_security(),
    ))).all()
    income_rows = (await db.execute(_adjustment_sum_query(
        portfolio_id, as_of, group_by_account,
        "Revenu", Transaction.ticker, list({r.ticker for r in ticker_rows}),
    ))).all()

    fee_by_key = {_adjustment_key(r, group_by_account, "currency"): float(r.adj or 0) for r in fee_rows}
    # Income only counts when booked in the position's own currency (a EUR-denominated
    # credit on a JPY position is not JPY units).
    income_by_key = {
        _adjustment_key(r, group_by_account, "ticker", "currency"): float(r.adj or 0) for r in income_rows
    }

    result = {}
    for r in ticker_rows:
        adj = fee_by_key.get(_adjustment_key(r, group_by_account, "currency"), 0.0) \
            + income_by_key.get(_adjustment_key(r, group_by_account, "ticker", "currency"), 0.0)
        result[(r.account_id, r.ticker) if group_by_account else r.ticker] = adj
    return result


def to_eur(price: float, currency: str, spot_rates: dict[str, float]) -> float:
    """Convert a price to EUR using known spot rates (from asset_prices for forex tickers).

    Handles GBp (pence) → GBP → EUR conversion automatically.
    Falls back to returning the price unchanged if no rate is available, and logs a warning
    the first time a currency has none (the price sync fetches every currency's rate, see
    get_active_tickers).
    """
    if currency == "EUR":
        return price
    if currency == "GBp":
        # London Stock Exchange quotes in pence; convert to pounds first
        price = price / 100.0
        currency = "GBP"
    rate_key = f"{currency}EUR=X"
    rate = spot_rates.get(rate_key)
    if rate is not None:
        return price * rate
    if currency not in _missing_rate_warned:
        _missing_rate_warned.add(currency)
        logger.warning("No %s rate known: amounts in %s are counted unconverted", rate_key, currency)
    return price


def spot_rates_by_date(fx_rows, dates: list[date]) -> dict[date, dict[str, float]]:
    """Pure: {date: {ticker: rate}} for each of `dates` (sorted), from forex rows (ticker, date,
    price) sorted by date: the latest rate at or before the date, else the ticker's earliest rate
    (better than to_eur leaving an amount unconverted before the history starts)."""
    current: dict[str, float] = {}
    for row in fx_rows:
        current.setdefault(row.ticker, row.price)
    by_date: dict[date, dict[str, float]] = {}
    i = 0
    for d in dates:
        while i < len(fx_rows) and fx_rows[i].date <= d:
            current[fx_rows[i].ticker] = fx_rows[i].price
            i += 1
        by_date[d] = dict(current)
    return by_date


async def get_spot_rates_by_date(db: AsyncSession, dates: list[date]) -> dict[date, dict[str, float]]:
    """get_spot_rates for each of `dates` at once (see spot_rates_by_date), for a series that
    values every day at that day's rates."""
    result = await db.execute(
        select(AssetPrice.ticker, AssetPrice.date, AssetPrice.price)
        .where(_FX_TICKERS)
        .order_by(AssetPrice.date)
    )
    return spot_rates_by_date(result.all(), dates)


async def _latest_rows(db: AsyncSession, ticker_filter, as_of: Optional[date]) -> list[AssetPrice]:
    """The latest AssetPrice row of every ticker matching `ticker_filter` (a SQL condition on
    AssetPrice.ticker), or the latest at or before `as_of` when given. The one query behind
    every "latest price" lookup below."""
    where_clauses = [ticker_filter]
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
    return list(result.scalars().all())


async def get_latest_price_rows(
    db: AsyncSession, tickers, as_of: Optional[date] = None,
) -> dict[str, AssetPrice]:
    """{ticker: AssetPrice} — each ticker's latest price row (date and source included), or the
    latest at or before `as_of`. Tickers with no price are absent."""
    if not tickers:
        return {}
    return {row.ticker: row for row in await _latest_rows(db, AssetPrice.ticker.in_(list(tickers)), as_of)}


async def get_latest_prices(
    db: AsyncSession, tickers, as_of: Optional[date] = None,
) -> dict[str, tuple[float, str]]:
    """{ticker: (price, currency)} — like get_latest_price_rows, price and currency only."""
    rows = await get_latest_price_rows(db, tickers, as_of)
    return {ticker: (row.price, row.currency) for ticker, row in rows.items()}


async def get_spot_rates(db: AsyncSession, as_of: Optional[date] = None) -> dict[str, float]:
    """{ticker: rate} for every forex ticker (GBPEUR=X...) — the latest rate, or the latest at
    or before `as_of`. The single implementation of "latest FX rate" in this app."""
    return {row.ticker: row.price for row in await _latest_rows(db, _FX_TICKERS, as_of)}
