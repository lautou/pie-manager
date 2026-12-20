# SPDX-License-Identifier: AGPL-3.0-or-later
"""Cash held on broker accounts, one wallet per currency (issue #186).

An account (broker × portfolio) holds cash in its broker's main currency (Broker.currency) and
in any other currency listed in Broker.cash_currencies. Each wallet's balance is stored in its
own currency in account_cash_balances and valued at today's rate wherever a EUR total is shown.

Which wallet a transaction moves (settlement_currency):
- a forex-position row (JPYEUR=X, not a fee) or a share grant moves none;
- a transaction in a currency the account holds moves that wallet, by its native amount;
- otherwise, on a EUR-based broker, the EUR wallet by its EUR equivalent (the broker converted
  at the trade), exactly as before wallets existed;
- otherwise the entry is rejected: converting silently would corrupt the balance.

The transaction records the wallet it moved (Transaction.cash_currency), and editing or
deleting it reverses that wallet, whatever the broker's wallets have become since.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Iterable, Optional

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models import AccountCashBalance, Broker, PortfolioAccount, Product, Transaction
from app.services.price_service import get_spot_rates, to_eur, r2

CASH_TICKER_PREFIX = "LIQUIDITE."
_EUR_CASH_TICKER = "LIQUIDITE.EURO"
_FOREX_TICKER_RE = re.compile(r"^[A-Z]{3}EUR=X$")
# Below this, a balance left by rounding counts as zero (same tolerance as fee matching).
ZERO_BALANCE_TOLERANCE = 0.005


def cash_ticker(currency: str) -> str:
    """The cash product of a currency: LIQUIDITE.EURO for EUR (kept as is, existing data uses
    it everywhere), LIQUIDITE.<ISO code> for any other currency."""
    return _EUR_CASH_TICKER if currency == "EUR" else f"{CASH_TICKER_PREFIX}{currency}"


def is_cash_ticker(ticker: str) -> bool:
    return ticker.startswith(CASH_TICKER_PREFIX)


def cash_ticker_clause(column):
    """SQL counterpart of is_cash_ticker, for a ticker column."""
    return column.like(f"{CASH_TICKER_PREFIX}%")


def forex_ticker_clause(column):
    """SQL counterpart of is_forex_ticker, for a ticker column."""
    return column.op("~")(_FOREX_TICKER_RE.pattern)


def is_forex_ticker(ticker: str) -> bool:
    """A currency-pair position ticker (JPYEUR=X, USDEUR=X...)."""
    return bool(_FOREX_TICKER_RE.match(ticker))


def broker_wallets(broker: Broker) -> list[str]:
    """Currencies the broker's accounts hold cash in, main currency first."""
    extra = [c for c in (broker.cash_currencies or []) if c != broker.currency]
    return [broker.currency, *extra]


def _moves_no_cash(tx_type: str, ticker: str, operation: Optional[str]) -> bool:
    """A forex-position row tracks a conversion, not a cash flow (its EUR side is a separate
    LIQUIDITE row); a fee sharing that ticker is still a real cost. A share grant moves no
    cash even when it records a fair-value cost basis."""
    return (ticker.endswith("EUR=X") and tx_type != "Frais") or operation == "Attribution"


def settlement_currency(
    broker: Broker, tx_currency: str, tx_type: str, ticker: str, operation: Optional[str],
) -> Optional[str]:
    """The wallet a new transaction moves, or None. Raises 400 when the transaction's currency
    has no wallet on a broker whose main wallet isn't EUR (see the module docstring)."""
    if _moves_no_cash(tx_type, ticker, operation):
        return None
    if tx_currency in broker_wallets(broker):
        return tx_currency
    if broker.currency == "EUR":
        return "EUR"
    raise ApiError(
        400, "cash.no_wallet", "{broker} holds no {currency} cash: add {currency} to its currencies first",
        broker=broker.name, currency=tx_currency,
    )


def wallet_amount(cash_currency: Optional[str], total_amount: float, total_amount_eur: float) -> float:
    """How much a row moves its wallet: the EUR equivalent for the EUR wallet (a EUR row, or a
    foreign trade the broker converted), the native amount for any other wallet. For a fee,
    total_amount is the real amount; its quantity (-1) only counts fee events."""
    if cash_currency is None:
        return 0.0
    return total_amount_eur if cash_currency == "EUR" else total_amount


def wallet_amount_clause():
    """SQL counterpart of wallet_amount, for a row whose cash_currency is set."""
    return case(
        (Transaction.cash_currency == "EUR", Transaction.total_amount_eur),
        else_=Transaction.total_amount,
    )


def check_forex_position_allowed(broker: Broker, ticker: str, tx_type: str) -> None:
    """A forex position and a cash wallet in the same currency can't share an account: a fee in
    that currency would be taken from both (the forex adjustment and the wallet)."""
    if tx_type == "Frais" or not is_forex_ticker(ticker):
        return
    currency = ticker[:3]
    if currency in broker_wallets(broker):
        raise ApiError(
            400, "cash.forex_position_conflict",
            "{broker} holds {currency} cash: a {ticker} position can't be held on the same account",
            broker=broker.name, currency=currency, ticker=ticker,
        )


async def move_wallet(
    db: AsyncSession, portfolio_id: int, broker_id: int, currency: Optional[str], delta: float,
) -> None:
    """Adds `delta` (in `currency` units) to an account's wallet, creating the wallet on first
    use. No-op for a row that moves no cash, or for an account that doesn't exist."""
    if currency is None or delta == 0:
        return
    wallet = await db.get(AccountCashBalance, (portfolio_id, broker_id, currency))
    if wallet is None:
        account = await db.get(PortfolioAccount, (portfolio_id, broker_id))
        if account is None:
            return
        wallet = AccountCashBalance(portfolio_id=portfolio_id, broker_id=broker_id, currency=currency, balance=0.0)
        db.add(wallet)
        await db.flush()
    wallet.balance = r2((wallet.balance or 0.0) + delta)


async def recorded_wallet(db: AsyncSession, tx: Transaction) -> Optional[str]:
    """The wallet tx moved. A row that moves cash but has no recorded wallet was written
    without going through the transaction service (the 2026-12 migration fills every existing
    row): it falls back to the current rule."""
    if tx.cash_currency is not None or _moves_no_cash(tx.type, tx.ticker, tx.operation):
        return tx.cash_currency
    broker = await db.get(Broker, tx.account_id)
    if broker is None:
        return None
    return settlement_currency(broker, tx.currency, tx.type, tx.ticker, tx.operation)


async def apply_transaction_cash(db: AsyncSession, tx: Transaction, sign: int = 1) -> None:
    """Moves tx's recorded wallet by tx's amount (sign=1), or reverses it (sign=-1)."""
    currency = await recorded_wallet(db, tx)
    amount = wallet_amount(currency, tx.total_amount, tx.total_amount_eur)
    await move_wallet(db, tx.portfolio_id, tx.account_id, currency, sign * amount)


async def account_wallets(
    db: AsyncSession, portfolio_id: int, broker_id: Optional[int] = None,
) -> list[AccountCashBalance]:
    """Every wallet row of a portfolio's accounts (or of one account), sorted for display."""
    stmt = select(AccountCashBalance).where(AccountCashBalance.portfolio_id == portfolio_id)
    if broker_id is not None:
        stmt = stmt.where(AccountCashBalance.broker_id == broker_id)
    stmt = stmt.order_by(AccountCashBalance.broker_id, AccountCashBalance.currency)
    return list((await db.execute(stmt)).scalars().all())


async def wallet_balances_at(db: AsyncSession, portfolio_id: int, as_of: date) -> dict[tuple[int, str], float]:
    """Each wallet's balance at the end of `as_of`, {(broker_id, currency): balance in that
    currency}: today's stored balance minus every movement dated after `as_of`.

    Rolled back from the stored balance, never summed forward from the first transaction: the
    stored balance is the verified figure (see CLAUDE.md, a forward sum doesn't reproduce it).
    Each movement is exactly what apply_transaction_cash applied: the recorded wallet, by
    wallet_amount. A movement on a wallet that doesn't exist was never applied (move_wallet
    skips an account that doesn't exist), so it isn't rolled back either."""
    balances = {(w.broker_id, w.currency): w.balance or 0.0 for w in await account_wallets(db, portfolio_id)}

    def roll_back(broker_id: int, currency: str, amount: float) -> None:
        if (broker_id, currency) in balances:
            balances[(broker_id, currency)] -= amount

    later = (Transaction.portfolio_id == portfolio_id, Transaction.date > as_of)
    recorded = await db.execute(
        select(Transaction.account_id, Transaction.cash_currency, func.sum(wallet_amount_clause()))
        .where(*later, Transaction.cash_currency.is_not(None))
        .group_by(Transaction.account_id, Transaction.cash_currency)
    )
    for broker_id, currency, amount in recorded.all():
        roll_back(broker_id, currency, amount or 0.0)
    # A row with no recorded wallet: the same fallback as apply_transaction_cash.
    unrecorded = await db.execute(select(Transaction).where(*later, Transaction.cash_currency.is_(None)))
    for tx in unrecorded.scalars().all():
        currency = await recorded_wallet(db, tx)
        if currency is not None:
            roll_back(tx.account_id, currency, wallet_amount(currency, tx.total_amount, tx.total_amount_eur))
    return balances


async def cash_eur_at(db: AsyncSession, portfolio_id: int, as_of: date) -> float:
    """The portfolio's cash at the end of `as_of`, every wallet in EUR at that day's rate."""
    balances = await wallet_balances_at(db, portfolio_id, as_of)
    spot_rates = await get_spot_rates(db, as_of=as_of)
    return r2(sum(to_eur(amount, currency, spot_rates) for (_, currency), amount in balances.items()))


def wallets_value_eur(wallets: Iterable[AccountCashBalance], spot_rates: dict[str, float]) -> float:
    """Sum of wallets at today's rate (`<CUR>EUR=X` prices, see dashboard_service.get_spot_rates)."""
    return sum(to_eur(w.balance, w.currency, spot_rates) for w in wallets)


async def ensure_cash_products(db: AsyncSession, currencies: Iterable[str]) -> None:
    """Creates the cash product of each currency if missing, so a wallet can be deposited to or
    withdrawn from without the user creating the product by hand (issue #186)."""
    tickers = {cash_ticker(c): c for c in currencies}
    existing = set((await db.execute(select(Product.ticker).where(Product.ticker.in_(tickers)))).scalars().all())
    for ticker, currency in sorted(tickers.items()):
        if ticker not in existing:
            db.add(Product(
                ticker=ticker, name=f"Liquidités {currency}", category="Actif",
                instrument_type="Cash", currency=currency,
            ))
    await db.flush()


async def check_wallets_change(db: AsyncSession, broker: Broker, new_wallets: list[str]) -> None:
    """Validates a change of a broker's wallets (main currency or other currencies) and deletes
    the rows of the wallets it removes.

    A wallet can only go when every account's balance in it is zero and no transaction still
    records it (editing one later would target a wallet that no longer exists). A new wallet
    can't be added in a currency the broker holds a forex position in (see
    check_forex_position_allowed)."""
    old = broker_wallets(broker)
    removed = [c for c in old if c not in new_wallets]
    added = [c for c in new_wallets if c not in old]
    for currency in removed:
        rows = (await db.execute(select(AccountCashBalance).where(
            AccountCashBalance.broker_id == broker.id, AccountCashBalance.currency == currency,
        ))).scalars().all()
        if any(abs(r.balance) >= ZERO_BALANCE_TOLERANCE for r in rows):
            raise ApiError(
                400, "cash.wallet_not_empty",
                "{broker} still holds {currency} cash: bring the balance to zero before removing the {currency} wallet",
                broker=broker.name, currency=currency,
            )
        referenced = (await db.execute(select(Transaction.id).where(
            Transaction.account_id == broker.id, Transaction.cash_currency == currency,
        ).limit(1))).scalar_one_or_none()
        if referenced is not None:
            raise ApiError(
                400, "cash.wallet_in_use",
                "Transactions on {broker} still use its {currency} cash: the {currency} wallet can't be removed",
                broker=broker.name, currency=currency,
            )
        for row in rows:
            await db.delete(row)
    for currency in added:
        forex = (await db.execute(select(Transaction.id).where(
            Transaction.account_id == broker.id, Transaction.ticker == f"{currency}EUR=X",
            Transaction.type != "Frais",
        ).limit(1))).scalar_one_or_none()
        if forex is not None:
            raise ApiError(
                400, "cash.wallet_forex_conflict",
                "{broker} holds a {currency}EUR=X position: it can't also hold {currency} cash",
                broker=broker.name, currency=currency,
            )
    await ensure_cash_products(db, [c for c in new_wallets if c != "EUR"])
