# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Transaction ledger business logic: create/update/delete core mutations, running-balance
(balance_eur/balance_currency) computation and propagation, account cash-balance updates, and
auto-linked courtage/TTF fee handling.

Extracted from app.api.routers.transactions, which used to hold this ~450-line ledger engine
directly — every other domain in this app (pv_service, rebalancing_service, snapshot_service,
macro_indicators_service...) already has a dedicated service module; transactions, the most
business-critical, highest-risk domain, was the one exception. The router now only does
request validation (via Depends and get_transaction), calls the *_core functions (and
list_transactions for its listing) below, and owns
commit/refresh/snapshot-trigger — the same split create_transaction_core already established
for the bulk-import feature (app.services.import_service), now applied consistently to
update/delete too.
"""
from __future__ import annotations

from typing import Optional
from datetime import date as Date

from pgqueuer import Queries
from pydantic import BaseModel, model_validator
from sqlalchemy import select, func as sa_func, cast, Numeric, update as sa_update, case as sa_case
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import api_error
from app.models import Transaction, Broker, PortfolioAccount, Product
from app.services.cash_service import (
    apply_transaction_cash, check_forex_position_allowed, move_wallet, recorded_wallet,
    settlement_currency, wallet_amount,
)
from app.services.price_service import r2


class ExecutionItem(BaseModel):
    """One execution of a fractional order (additional executions beyond the first)."""
    date: Date
    quantity: float
    unit_price: float
    exchange_rate: float = 1.0


class FeeLine(BaseModel):
    """One linked fee as the broker shows it: a fee product (its currency is the product's,
    EUR or the transaction's own currency) and the amount in that currency (issue #173)."""
    ticker: str
    amount: float


class TransactionCreate(BaseModel):
    portfolio_id: int
    account_id: int
    date: Date
    type: str
    ticker: str
    currency: str
    exchange_rate: float = 1.0
    quantity: float
    unit_price: float
    balance_currency: Optional[float] = None
    balance_eur: Optional[float] = None
    linked_transaction_id: Optional[int] = None
    # Sub-classification for type='Actif': Achat / Vente / Attribution (free grant)
    operation: Optional[str] = None
    # Linked fee lines, each in its own product's currency (issue #173). Actif only, never
    # on an Attribution. A zero amount is skipped (an empty pre-filled line).
    fees: list[FeeLine] = []
    # Fractional order: additional executions after the first
    additional_executions: list[ExecutionItem] = []

    # Derived fields are auto-computed in validator
    unit_price_eur: Optional[float] = None
    total_amount: Optional[float] = None
    total_amount_eur: Optional[float] = None

    @model_validator(mode="after")
    def compute_derived(self):
        self.unit_price_eur = self.unit_price * self.exchange_rate
        self.total_amount = self.quantity * self.unit_price
        self.total_amount_eur = self.total_amount * self.exchange_rate
        return self


class TransactionUpdate(BaseModel):
    date: Optional[Date] = None
    type: Optional[str] = None
    ticker: Optional[str] = None
    currency: Optional[str] = None
    exchange_rate: Optional[float] = None
    quantity: Optional[float] = None
    unit_price: Optional[float] = None
    balance_currency: Optional[float] = None
    balance_eur: Optional[float] = None
    linked_transaction_id: Optional[int] = None
    # Sub-classification for type='Actif': Achat / Vente / Attribution (free grant)
    operation: Optional[str] = None
    # When provided, the linked fees are synced to this list (unchanged lines are left
    # untouched, see _sync_linked_fees); None leaves them as they are.
    fees: Optional[list[FeeLine]] = None



async def get_transaction(db: AsyncSession, transaction_id: int) -> Optional[Transaction]:
    """The transaction with this id, or None."""
    result = await db.execute(select(Transaction).where(Transaction.id == transaction_id))
    return result.scalar_one_or_none()


async def list_transactions(
    db: AsyncSession,
    portfolio_id: int,
    account_id: Optional[int] = None,
    ticker: Optional[str] = None,
    currency: Optional[str] = None,
    date_from: Optional[Date] = None,
    date_to: Optional[Date] = None,
    linked_transaction_id: Optional[int] = None,
    skip: int = 0,
    limit: int = 5000,
) -> list[Transaction]:
    """A portfolio's transactions matching the optional filters (ticker and currency match
    case-insensitively on a substring), newest first (date, then id), paginated."""
    stmt = select(Transaction).where(Transaction.portfolio_id == portfolio_id)
    if account_id is not None:
        stmt = stmt.where(Transaction.account_id == account_id)
    if ticker:
        stmt = stmt.where(Transaction.ticker.ilike(f"%{ticker}%"))
    if currency:
        stmt = stmt.where(Transaction.currency.ilike(f"%{currency}%"))
    if date_from:
        stmt = stmt.where(Transaction.date >= date_from)
    if date_to:
        stmt = stmt.where(Transaction.date <= date_to)
    if linked_transaction_id is not None:
        stmt = stmt.where(Transaction.linked_transaction_id == linked_transaction_id)
    stmt = stmt.order_by(
        Transaction.date.desc(),
        Transaction.id.desc()
    ).offset(skip).limit(limit)
    result = await db.execute(stmt)
    return list(result.scalars().all())


def _no_neg_zero(v: float) -> float:
    """Normalize IEEE 754 negative zero (-0.0) to positive zero."""
    return v + 0.0


async def trigger_snapshot_recompute(portfolio_id: int, from_date: Date, queries: Queries) -> None:
    """portfolio_id is intentionally unused — compute_daily_snapshots_all_users recomputes
    ALL portfolios regardless (unchanged behavior, not addressed in this step)."""
    await queries.enqueue("compute_daily_snapshots_all_users", payload=from_date.isoformat().encode())


def _contributes_to_ledger(operation: Optional[str]) -> bool:
    """False for a free share Attribution — it never moves any cash or running-balance
    ledger even though total_amount_eur may carry a recorded fair-value cost basis for
    WACOP (pv_service.py). True for everything else (Achat/Vente/None for Frais/Revenu).

    Uses the transaction's CURRENT operation value everywhere (not an old/new split) —
    same level of rigor this file already applies to tx_type/ticker changes. Reclassifying
    an existing transaction's operation (e.g. Achat -> Attribution) in the same edit as an
    amount/date change is a rare correction scenario; the ledger delta in that edge case
    may be imprecise, matching the existing behavior for type/ticker changes.
    """
    return operation != "Attribution"


def _before(before_date: Date, before_id: int):
    """Rows strictly before (before_date, before_id): date < before_date, or same date with
    a lower id."""
    return (Transaction.id != before_id) & (
        (Transaction.date < before_date)
        | ((Transaction.date == before_date) & (Transaction.id < before_id))
    )


async def _prev_balance(
    db: AsyncSession, column, scope: list, before_date: Date, before_id: int,
    ledger_only: tuple = (),
) -> Optional[float]:
    """Latest non-null `column` among the rows in `scope` before the pivot. When no row of
    the ledger comes before the pivot at all, the chain starts here, from 0 (issue #209: a
    brand-new account, or a backfill dated before an account's first row). When earlier rows
    exist but none carries a balance (legacy rows recorded before balances were tracked),
    there is nothing to build on: None, so the row shows "—" instead of a made-up figure.
    `ledger_only` narrows that "earlier row" check to the rows that belong to the chain."""
    pivot = _before(before_date, before_id)
    value = (await db.execute(
        select(column)
        .where(*scope, column.isnot(None), pivot)
        .order_by(Transaction.date.desc(), Transaction.id.desc())
        .limit(1)
    )).scalar_one_or_none()
    if value is not None:
        return float(value)
    earlier = (await db.execute(
        select(Transaction.id).where(*scope, *ledger_only, pivot).limit(1)
    )).scalar_one_or_none()
    return 0.0 if earlier is None else None


def _ledger_scope(account_id: int, portfolio_id: int) -> list:
    """The rows of one account's running balance: every row but a free share Attribution,
    which never carries a balance (see _contributes_to_ledger)."""
    return [
        Transaction.account_id == account_id,
        Transaction.portfolio_id == portfolio_id,
        Transaction.operation.is_distinct_from("Attribution"),
    ]


async def _prev_balance_eur(
    db: AsyncSession, account_id: int, portfolio_id: int, before_date: Date, before_id: int,
) -> Optional[float]:
    """The balance_eur to build on for a row at (before_date, before_id) on this account.
    Shared by every "find the running balance to build on top of" lookup in this file
    (create, fractional siblings, auto-created fees, and update's date-move/backfill paths)."""
    return await _prev_balance(
        db, Transaction.balance_eur, _ledger_scope(account_id, portfolio_id), before_date, before_id,
    )


async def _prev_balance_currency(
    db: AsyncSession, account_id: int, portfolio_id: int, currency: str, before_date: Date, before_id: int,
) -> Optional[float]:
    """Same as _prev_balance_eur, but for the per-currency balance_currency chain (only
    relevant for non-EUR transactions, since EUR balance_currency always equals balance_eur).
    Its ledger holds the rows in that currency whose money moved in that currency (see
    _tracks_currency_balance, fees included since some are tracked whatever wallet paid
    them): a USD trade a EUR broker settled in EUR doesn't stop a later USD wallet's chain
    from starting at 0."""
    scope = _ledger_scope(account_id, portfolio_id) + [Transaction.currency == currency]
    moved_currency = (
        Transaction.cash_currency.is_(None)
        | (Transaction.cash_currency == currency)
        | (Transaction.type == "Frais")
    )
    return await _prev_balance(
        db, Transaction.balance_currency, scope, before_date, before_id, ledger_only=(moved_currency,),
    )


async def _propagate_balance_eur_delta(
    db: AsyncSession, account_id: int, portfolio_id: int, after_date: Date, after_id: int, delta: float,
    *, synchronize_session: bool | str | None = None,
) -> None:
    """Adds `delta` to balance_eur of every transaction on this account strictly after
    (after_date, after_id) — i.e. date > after_date, or same date with a higher id. Callers
    already guard on `delta != 0`/`_contributes_to_ledger` before calling, so this issues the
    UPDATE unconditionally. `synchronize_session` is threaded through explicitly rather than
    defaulted — update_transaction_core's date-move path relies on `False` there (it flushes
    and manages session state itself around these calls), while create_transaction_core's
    single call leaves it unset; preserved exactly as each call site had it before this was
    extracted, not normalized to one choice.

    Also keeps balance_currency in sync for EUR-currency rows (it must always equal
    balance_eur there) — a non-EUR row's balance_currency tracks its own native-currency
    chain instead (via total_amount, not this EUR delta) and is left untouched here; that
    chain is propagated separately by each caller's own non-EUR retroactive-update block."""
    new_balance_eur = sa_func.round(cast(Transaction.balance_eur + delta, Numeric), 2)
    stmt = (
        sa_update(Transaction)
        .where(
            Transaction.account_id == account_id,
            Transaction.portfolio_id == portfolio_id,
            Transaction.balance_eur.isnot(None),
            (Transaction.date > after_date) |
            ((Transaction.date == after_date) & (Transaction.id > after_id)),
        )
        .values(
            balance_eur=new_balance_eur,
            balance_currency=sa_case(
                (Transaction.currency == "EUR", new_balance_eur),
                else_=Transaction.balance_currency,
            ),
        )
    )
    if synchronize_session is not None:
        stmt = stmt.execution_options(synchronize_session=synchronize_session)
    await db.execute(stmt)


def _tracks_currency_balance(tx: Transaction, parent: Optional[Transaction] = None) -> bool:
    """Whether a non-EUR row feeds its currency's balance_currency chain: only when money in
    that currency really moved (issue #186), so a USD trade the broker settled in EUR shows no
    phantom USD balance. That is: its own wallet moved, or it is a forex-position row
    (cash_currency None), or it is a fee the forex adjustment takes from that currency's
    position (an unlinked fee, or one linked to a forex-position row: see
    price_service.get_forex_position_adjustments)."""
    if tx.cash_currency is None or tx.cash_currency == tx.currency:
        return True
    return tx.type == "Frais" and (parent is None or parent.ticker.endswith("EUR=X"))


async def _linked_parent(db: AsyncSession, tx: Transaction) -> Optional[Transaction]:
    if tx.linked_transaction_id is None:
        return None
    return await db.get(Transaction, tx.linked_transaction_id)


async def _propagate_balance_currency_delta(
    db: AsyncSession, account_id: int, portfolio_id: int, currency: str, after_date: Date, after_id: int,
    delta: float,
) -> None:
    """Adds `delta` (native currency units) to balance_currency of every later transaction in
    `currency` on this account — the non-EUR counterpart of _propagate_balance_eur_delta,
    which only keeps EUR rows' balance_currency in sync."""
    await db.execute(
        sa_update(Transaction)
        .where(
            Transaction.account_id == account_id,
            Transaction.portfolio_id == portfolio_id,
            Transaction.currency == currency,
            Transaction.balance_currency.isnot(None),
            Transaction.id != after_id,
            (Transaction.date > after_date) |
            ((Transaction.date == after_date) & (Transaction.id > after_id)),
        )
        .values(balance_currency=sa_func.round(cast(Transaction.balance_currency + delta, Numeric), 2))
    )


# The two fee products the transaction form has always been able to use without the user
# creating them first: no migration seeds them, so a fresh install gets them on first use,
# exactly as before issue #173 (when their tickers were hard-coded here).
_STANDARD_FEE_PRODUCTS = {
    "FRAIS.COURTAGE.EUR": ("Frais de courtage EUR", "Courtage"),
    "FRAIS.TTF.EUR": ("Taxe sur les transactions financières", "TTF"),
}


async def _resolve_fee_lines(
    db: AsyncSession, fees: list[FeeLine], tx_type: str, operation: Optional[str], tx_currency: str,
) -> list[tuple[str, float, str]]:
    """Validates linked fee lines and returns them as (ticker, amount, currency), skipping
    zero amounts. A fee product must exist with category 'Frais', and its currency must be
    EUR or the transaction's own currency: any other currency would need a second exchange
    rate. Only an Actif transaction other than an Attribution carries fees."""
    lines = []
    for fee in fees:
        if fee.amount < 0:
            raise api_error(400, "fee.amount_not_positive", "Fee amount must be positive ({ticker})", ticker=fee.ticker)
        if fee.amount > 0:
            lines.append(fee)
    if not lines:
        return []
    if tx_type != "Actif" or operation == "Attribution":
        raise api_error(400, "fee.not_allowed", "Linked fees are only allowed on an Actif transaction other than an Attribution")
    tickers = {f.ticker for f in lines}
    existing = set((await db.execute(select(Product.ticker).where(Product.ticker.in_(tickers)))).scalars().all())
    for ticker in sorted(tickers & _STANDARD_FEE_PRODUCTS.keys() - existing):
        name, fee_type = _STANDARD_FEE_PRODUCTS[ticker]
        db.add(Product(ticker=ticker, name=name, category="Frais", currency="EUR", fee_type=fee_type))
    await db.flush()
    currency_by_ticker = dict((await db.execute(
        select(Product.ticker, Product.currency).where(Product.ticker.in_(tickers), Product.category == "Frais")
    )).all())
    resolved = []
    for fee in lines:
        currency = currency_by_ticker.get(fee.ticker)
        if currency is None:
            raise api_error(400, "fee.unknown_product", "Unknown fee product: {ticker}", ticker=fee.ticker)
        if currency not in ("EUR", tx_currency):
            raise api_error(
                400, "fee.wrong_currency",
                "Fee {ticker} is in {currency}: a linked fee must be in EUR or in the transaction's currency ({tx_currency})",
                ticker=fee.ticker, currency=currency, tx_currency=tx_currency,
            )
        resolved.append((fee.ticker, fee.amount, currency))
    return resolved


async def _create_fee_transaction(
    db: AsyncSession, tx: Transaction, fee_ticker: str, fee_amount: float, fee_currency: str,
) -> Transaction:
    """Create and balance-stamp a linked Frais transaction for `tx`, then apply its cash
    impact. The amount is in the fee's own currency (EUR or tx's currency); its EUR
    equivalent uses tx's own exchange rate, never another rate, so "fee deducted before
    conversion" and "fee converted on its own" give the same EUR result (issue #173)."""
    rate = 1.0 if fee_currency == "EUR" else tx.exchange_rate
    fee_eur = fee_amount * rate
    broker = await db.get(Broker, tx.account_id)
    fee_tx = Transaction(
        portfolio_id=tx.portfolio_id,
        account_id=tx.account_id,
        date=tx.date,
        type="Frais",
        ticker=fee_ticker,
        currency=fee_currency,
        exchange_rate=rate,
        quantity=-1,
        unit_price=fee_amount,
        unit_price_eur=fee_eur,
        total_amount=-fee_amount,
        total_amount_eur=-fee_eur,
        linked_transaction_id=tx.id,
        cash_currency=settlement_currency(broker, fee_currency, "Frais", fee_ticker, None),
    )
    db.add(fee_tx)
    await db.flush()
    prev_fee_balance = await _prev_balance_eur(db, fee_tx.account_id, fee_tx.portfolio_id, fee_tx.date, fee_tx.id)
    if prev_fee_balance is not None:
        fee_tx.balance_eur = _no_neg_zero(r2(prev_fee_balance - fee_eur))
        if fee_currency == "EUR":
            fee_tx.balance_currency = fee_tx.balance_eur
        elif _tracks_currency_balance(fee_tx, tx):
            prev_curr = await _prev_balance_currency(
                db, fee_tx.account_id, fee_tx.portfolio_id, fee_currency, fee_tx.date, fee_tx.id,
            )
            if prev_curr is not None:
                fee_tx.balance_currency = _no_neg_zero(r2(prev_curr - fee_amount))
    await apply_transaction_cash(db, fee_tx)
    # Retroactive update: a fee entered for a backfilled past transaction must shift the
    # running balance_eur/balance_currency of every already-existing later transaction too —
    # same as the main transaction's own propagation in the caller. Without this, a fee
    # recorded for a date earlier than transactions already in the ledger silently never
    # reaches their displayed "Contrevaleur solde EUR".
    await _propagate_balance_eur_delta(db, fee_tx.account_id, fee_tx.portfolio_id, fee_tx.date, fee_tx.id, -fee_eur)
    if fee_currency != "EUR" and _tracks_currency_balance(fee_tx, tx):
        await _propagate_balance_currency_delta(
            db, fee_tx.account_id, fee_tx.portfolio_id, fee_currency, fee_tx.date, fee_tx.id, -fee_amount,
        )
    return fee_tx


def _in_currency_chain(tx: Transaction, parent: Optional[Transaction]) -> bool:
    """Whether a row feeds a balance_currency chain of its own: a non-EUR row that moves a
    ledger (not an Attribution) and whose money moved in its currency. An EUR row's
    balance_currency just mirrors balance_eur."""
    return tx.currency != "EUR" and _contributes_to_ledger(tx.operation) and _tracks_currency_balance(tx, parent)


async def _remove_row(db: AsyncSession, row: Transaction) -> None:
    """Exact reverse of creating `row`: gives its wallet back what it moved, shifts every
    later running balance back by its amount (issue #213), then deletes it."""
    await apply_transaction_cash(db, row, -1)
    if _contributes_to_ledger(row.operation):
        await _propagate_balance_eur_delta(
            db, row.account_id, row.portfolio_id, row.date, row.id, -row.total_amount_eur,
            synchronize_session=False,
        )
    if _in_currency_chain(row, await _linked_parent(db, row)):
        await _propagate_balance_currency_delta(
            db, row.account_id, row.portfolio_id, row.currency, row.date, row.id, -row.total_amount,
        )
    await db.delete(row)


async def _sync_linked_fees(
    db: AsyncSession, tx: Transaction, lines: list[tuple[str, float, str]], rate_changed: bool,
) -> None:
    """Makes tx's linked fees match `lines`. A linked fee that already matches a line (same
    ticker and amount, same date as tx, and tx's rate unchanged for a non-EUR fee) is left
    completely untouched — re-saving a transaction without changing its fees must never
    rewrite them, whatever rate or rounding they were originally recorded with. Every other
    existing fee is removed (fully reversed) and every unmatched line is created."""
    existing = list((await db.execute(
        select(Transaction).where(Transaction.linked_transaction_id == tx.id).order_by(Transaction.id)
    )).scalars().all())
    to_create = []
    for ticker, amount, currency in lines:
        match = next((
            f for f in existing
            if f.ticker == ticker and abs(f.unit_price - amount) < 0.005 and f.date == tx.date
            and not (rate_changed and f.currency != "EUR")
        ), None)
        if match is not None:
            existing.remove(match)
        else:
            to_create.append((ticker, amount, currency))
    for fee_tx in existing:
        await _remove_row(db, fee_tx)
    if existing:
        await db.flush()
    for ticker, amount, currency in to_create:
        await _create_fee_transaction(db, tx, ticker, amount, currency)


async def _enter_running_balances(db: AsyncSession, tx: Transaction) -> None:
    """Gives a newly added row its running balances and shifts the later rows' by its amount.

    balance_eur continues the account's chain (set unless given); balance_currency mirrors it
    on an EUR row and continues the currency's own chain on a non-EUR row. A free share
    Attribution never gets one: it moved no cash, even though total_amount_eur may carry a
    recorded fair-value cost basis for WACOP (see _contributes_to_ledger); it displays "—".

    The shift covers a row entered after the fact (a missing fee, a backfilled trade): every
    later balance must move by the same amount.
    """
    if not _contributes_to_ledger(tx.operation):
        return
    if tx.balance_eur is None:
        prev_balance = await _prev_balance_eur(db, tx.account_id, tx.portfolio_id, tx.date, tx.id)
        if prev_balance is not None:
            tx.balance_eur = _no_neg_zero(r2(prev_balance + tx.total_amount_eur))
            if tx.currency == "EUR" and tx.balance_currency is None:
                tx.balance_currency = tx.balance_eur
            # total_amount = quantity × unit_price in the row's own currency
            elif tx.balance_currency is None and _tracks_currency_balance(tx):
                prev_curr_balance = await _prev_balance_currency(
                    db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id,
                )
                if prev_curr_balance is not None:
                    tx.balance_currency = _no_neg_zero(r2(prev_curr_balance + tx.total_amount))

    if tx.total_amount_eur != 0:
        await _propagate_balance_eur_delta(db, tx.account_id, tx.portfolio_id, tx.date, tx.id, tx.total_amount_eur)
    if (tx.currency != "EUR" and tx.balance_currency is not None and tx.total_amount != 0
            and _tracks_currency_balance(tx)):
        await _propagate_balance_currency_delta(
            db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id, tx.total_amount,
        )


async def create_transaction_core(body: TransactionCreate, db: AsyncSession) -> Transaction:
    """Everything create_transaction does up to (but not including) commit/refresh/snapshot
    trigger. Extracted so the bulk-import feature can call this once per row inside a single
    atomic DB transaction — calling the route function N times would commit each row
    individually, making an all-or-nothing rollback across the whole import impossible.
    """
    # Verify account ownership: the account must belong to the same portfolio
    acct_result = await db.execute(select(Broker).where(Broker.id == body.account_id))
    account = acct_result.scalar_one_or_none()
    if account is None:
        raise api_error(400, "transaction.broker_not_found", "Broker not found")
    pa_result = await db.execute(
        select(PortfolioAccount).where(
            PortfolioAccount.broker_id == account.id,
            PortfolioAccount.portfolio_id == body.portfolio_id,
        )
    )
    if pa_result.scalar_one_or_none() is None:
        raise api_error(400, "transaction.broker_not_in_portfolio", "Broker does not belong to the specified portfolio")

    fee_lines = await _resolve_fee_lines(db, body.fees, body.type, body.operation, body.currency)
    check_forex_position_allowed(account, body.ticker, body.type)
    cash_currency = settlement_currency(account, body.currency, body.type, body.ticker, body.operation)

    tx = Transaction(**body.model_dump(exclude={"fees", "additional_executions"}), cash_currency=cash_currency)
    db.add(tx)
    await db.flush()  # get tx.id before updating account and balance

    await _enter_running_balances(db, tx)

    # Any transaction moves its wallet (deposit, buy, sell, fee, dividend), see cash_service
    await apply_transaction_cash(db, tx)

    # Auto-create fractional sibling executions
    for exec_item in body.additional_executions:
        rate = exec_item.exchange_rate
        sibling = Transaction(
            portfolio_id=tx.portfolio_id,
            account_id=tx.account_id,
            date=exec_item.date,
            type=tx.type,
            ticker=tx.ticker,
            operation=tx.operation,
            currency=tx.currency,
            exchange_rate=rate,
            quantity=exec_item.quantity,
            unit_price=exec_item.unit_price,
            unit_price_eur=exec_item.unit_price * rate,
            total_amount=exec_item.quantity * exec_item.unit_price,
            total_amount_eur=exec_item.quantity * exec_item.unit_price * rate,
            fractional_parent_id=tx.id,
            cash_currency=tx.cash_currency,
        )
        db.add(sibling)
        await db.flush()
        # Same balances as any new row, including the shift of every later row's balance: a
        # backfilled multi-execution order must move them by each execution, not just the first.
        await _enter_running_balances(db, sibling)
        await apply_transaction_cash(db, sibling)

    # Linked fee rows, each on its own FRAIS.* product (never the parent asset's ticker) so
    # fee_type is derived uniformly from the product.
    for ticker, amount, currency in fee_lines:
        await _create_fee_transaction(db, tx, ticker, amount, currency)

    return tx


_SETTLEMENT_FIELDS = ("currency", "ticker", "type", "operation")


async def _move_wallet_after_update(
    db: AsyncSession, tx: Transaction, settlement_changed: bool, old_wallet: Optional[str], old_amount: float,
) -> None:
    """Brings the wallets in line with an edited row. The row keeps the wallet it recorded
    unless a field deciding the wallet really changed (decision 23 of issue #186): adding a
    wallet to the broker later must not move an old row to it. Same wallet: only the amount
    difference moves; another wallet: the old one is reversed, the new one moved."""
    new_wallet = old_wallet
    if settlement_changed:
        broker = await db.get(Broker, tx.account_id)
        new_wallet = settlement_currency(broker, tx.currency, tx.type, tx.ticker, tx.operation)
    tx.cash_currency = new_wallet
    new_amount = wallet_amount(new_wallet, tx.total_amount, tx.total_amount_eur)
    if new_wallet == old_wallet:
        await move_wallet(db, tx.portfolio_id, tx.account_id, new_wallet, r2(new_amount - old_amount))
    else:
        await move_wallet(db, tx.portfolio_id, tx.account_id, old_wallet, -old_amount)
        await move_wallet(db, tx.portfolio_id, tx.account_id, new_wallet, new_amount)


async def _sync_currency_chain(
    db: AsyncSession, tx: Transaction, parent: Optional[Transaction], old_currency: str, old_total: float,
    old_date: Date, old_in_chain: bool, date_changed: bool,
) -> None:
    """Brings the balance_currency chains in line with an edited non-EUR row (issue #213), the
    counterpart of what update_transaction_core does for balance_eur. Once the row's own
    wallet is settled: its old amount leaves the chain after its old position, its new
    amount joins the chain after its new one, and its own balance is rebuilt from the row
    before it, or shifted by the amount change when it stayed in place. An edit that changes
    nothing affecting the chain (the form resends every field) leaves every stored balance
    alone, only filling a still-null own balance."""
    new_in_chain = _in_currency_chain(tx, parent)
    moved = (date_changed or old_currency != tx.currency or old_in_chain != new_in_chain
             or old_total != tx.total_amount)
    if moved and old_in_chain and old_total != 0:
        await _propagate_balance_currency_delta(
            db, tx.account_id, tx.portfolio_id, old_currency, old_date, tx.id, -old_total,
        )
    if moved and new_in_chain and tx.total_amount != 0:
        await _propagate_balance_currency_delta(
            db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id, tx.total_amount,
        )
    if tx.currency == "EUR":
        return  # follows balance_eur
    if not new_in_chain:
        if moved:
            tx.balance_currency = None
        return
    if tx.balance_currency is None or date_changed or old_currency != tx.currency or not old_in_chain:
        prev = await _prev_balance_currency(db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id)
        tx.balance_currency = None if prev is None else _no_neg_zero(r2(prev + tx.total_amount))
    elif old_total != tx.total_amount:
        tx.balance_currency = _no_neg_zero(r2(tx.balance_currency + tx.total_amount - old_total))


async def _move_balance_eur_to_new_date(
    db: AsyncSession, tx: Transaction, old_date: Date, old_total_eur: float
) -> None:
    """A date edit: takes the row's old amount out of the running balances after its old
    position, recomputes its own balance at the new position, then shifts every row after
    that new position by its new amount."""
    # Flush the date change explicitly before bulk updates so the session
    # state is coherent and synchronize_session='evaluate' doesn't interfere.
    await db.flush()

    # Undo the old position: remove this tx's amount from all transactions that
    # were after it (date > old_date, or same old_date with higher id). Uses the
    # CURRENT operation (not an old/new split) — same rigor this file already
    # applies to tx_type/ticker changes; see _contributes_to_ledger.
    if old_total_eur != 0 and _contributes_to_ledger(tx.operation):
        await _propagate_balance_eur_delta(
            db, tx.account_id, tx.portfolio_id, old_date, tx.id, -old_total_eur,
            synchronize_session=False,
        )

    # Recalculate this tx's balance_eur at its new date position. A free share
    # Attribution never gets one (see _contributes_to_ledger) — always None.
    tx.balance_eur = None
    tx.balance_currency = None
    if _contributes_to_ledger(tx.operation):
        prev_balance = await _prev_balance_eur(db, tx.account_id, tx.portfolio_id, tx.date, tx.id)
        if prev_balance is not None:
            tx.balance_eur = _no_neg_zero(r2(prev_balance + tx.total_amount_eur))
            if tx.currency == "EUR":
                tx.balance_currency = tx.balance_eur

    # Apply the new position: add this tx's amount to all transactions after it.
    # Propagate regardless of tx.balance_eur — downstream running balances must shift
    # even when the moved tx itself has no prior to derive its own balance from.
    if tx.total_amount_eur != 0 and _contributes_to_ledger(tx.operation):
        await _propagate_balance_eur_delta(
            db, tx.account_id, tx.portfolio_id, tx.date, tx.id, tx.total_amount_eur,
            synchronize_session=False,
        )


async def _apply_balance_eur_delta_in_place(db: AsyncSession, tx: Transaction, old_total_eur: float) -> None:
    """An edit that keeps the date: shifts the row's own balance and every later row's by
    the change in its EUR amount (filling a still-missing balance first)."""
    # Auto-calculate balance_eur when still null (e.g. transaction created before this fix).
    # Built from the row's new amount, so the delta below must not be added to it again.
    filled_balance = False
    if tx.balance_eur is None and _contributes_to_ledger(tx.operation):
        prev_balance = await _prev_balance_eur(db, tx.account_id, tx.portfolio_id, tx.date, tx.id)
        if prev_balance is not None:
            tx.balance_eur = _no_neg_zero(r2(prev_balance + tx.total_amount_eur))
            filled_balance = True
            if tx.currency == "EUR" and tx.balance_currency is None:
                tx.balance_currency = tx.balance_eur

    delta = tx.total_amount_eur - old_total_eur

    # A free share Attribution never touches any running balance or the account
    # cash balance (see _contributes_to_ledger) — skip the whole block, using
    # CURRENT operation (same rigor already applied to tx_type/ticker changes).
    if delta != 0 and _contributes_to_ledger(tx.operation):
        # Update balance_eur of this transaction itself, unless just built from its new amount
        if tx.balance_eur is not None and not filled_balance:
            tx.balance_eur = _no_neg_zero(r2(tx.balance_eur + delta))
            if tx.currency == "EUR":
                tx.balance_currency = tx.balance_eur

        # Retroactive update: propagate the delta to all SUBSEQUENT transactions
        await _propagate_balance_eur_delta(
            db, tx.account_id, tx.portfolio_id, tx.date, tx.id, delta,
            synchronize_session=False,
        )


async def _sync_fees_after_update(
    db: AsyncSession, tx: Transaction, fees: list[FeeLine], old_rate: float
) -> None:
    """Syncs linked fees to the edited list. Skipped for a fractional sibling (it never owns
    fees) or a fractional parent with siblings (fees managed at order creation)."""
    has_siblings = (await db.execute(
        select(Transaction.id).where(Transaction.fractional_parent_id == tx.id).limit(1)
    )).scalar_one_or_none() is not None
    if tx.fractional_parent_id is None and not has_siblings:
        lines = await _resolve_fee_lines(db, fees, tx.type, tx.operation, tx.currency)
        await _sync_linked_fees(db, tx, lines, rate_changed=tx.exchange_rate != old_rate)


async def update_transaction_core(tx: Transaction, body: TransactionUpdate, db: AsyncSession) -> Transaction:
    """Everything update_transaction does up to (but not including) commit/refresh/snapshot
    trigger — same extraction rationale as create_transaction_core, applied consistently so
    the router stays a thin wrapper for every mutating endpoint, not just create."""
    old_total_eur = tx.total_amount_eur
    old_total = tx.total_amount
    old_currency = tx.currency
    old_date = tx.date
    old_rate = tx.exchange_rate
    parent = await _linked_parent(db, tx)
    old_in_chain = _in_currency_chain(tx, parent)
    old_wallet = await recorded_wallet(db, tx)
    old_wallet_amount = wallet_amount(old_wallet, tx.total_amount, tx.total_amount_eur)

    updates = body.model_dump(exclude_unset=True, exclude={"fees"})
    date_changed = "date" in updates and updates["date"] != old_date
    # Only a real change counts: the edit form resends every field, and recomputing the
    # derived EUR amounts of an untouched row would silently rewrite historical values stored
    # with a different rounding (and shift every later running balance by that difference).
    amounts_changed = any(
        f in updates and updates[f] != getattr(tx, f) for f in ("exchange_rate", "quantity", "unit_price")
    )
    settlement_changed = any(f in updates and updates[f] != getattr(tx, f) for f in _SETTLEMENT_FIELDS)

    for field, value in updates.items():
        setattr(tx, field, value)

    # Recompute derived fields if price/qty/rate changed
    if amounts_changed:
        tx.unit_price_eur = tx.unit_price * tx.exchange_rate
        tx.total_amount = tx.quantity * tx.unit_price
        tx.total_amount_eur = tx.total_amount * tx.exchange_rate

    if date_changed:
        await _move_balance_eur_to_new_date(db, tx, old_date, old_total_eur)
    else:
        await _apply_balance_eur_delta_in_place(db, tx, old_total_eur)

    await _move_wallet_after_update(db, tx, settlement_changed, old_wallet, old_wallet_amount)
    await _sync_currency_chain(db, tx, parent, old_currency, old_total, old_date, old_in_chain, date_changed)

    if body.fees is not None:
        await _sync_fees_after_update(db, tx, body.fees, old_rate)

    return tx


async def delete_transaction_core(tx: Transaction, db: AsyncSession) -> tuple[int, Date]:
    """Everything delete_transaction does up to (but not including) commit/snapshot trigger.
    Returns (portfolio_id, tx_date) for the caller's snapshot-recompute trigger call, since
    tx's own attributes become unsafe to rely on for that once it's been deleted."""
    portfolio_id, tx_date = tx.portfolio_id, tx.date

    # Delete fractional siblings first (they share the brokerage fee of the parent)
    siblings_result = await db.execute(
        select(Transaction).where(Transaction.fractional_parent_id == tx.id)
    )
    for sibling in siblings_result.scalars().all():
        await _remove_row(db, sibling)

    # Explicitly delete linked fee transactions (brokerage/TTF) so their cash and running
    # balances are reversed too
    children_result = await db.execute(
        select(Transaction).where(Transaction.linked_transaction_id == tx.id)
    )
    for child in children_result.scalars().all():
        await _remove_row(db, child)

    await _remove_row(db, tx)

    return portfolio_id, tx_date
