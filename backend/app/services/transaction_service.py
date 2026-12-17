# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Transaction ledger business logic: the public create/update/delete core mutations, listing and
lookup. The steps they run live in dedicated modules: running balances
(app.services.transaction_balances), linked fees (app.services.transaction_fees), the steps of
an edit (app.services.transaction_update_steps), and the request schemas
(app.services.transaction_schemas, imported here so this module stays the routers' single
entry point).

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
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import api_error
from app.models import Transaction, Broker, PortfolioAccount
from app.services.cash_service import (
    apply_transaction_cash, check_forex_position_allowed, recorded_wallet, settlement_currency,
    wallet_amount,
)
from app.services.transaction_balances import (
    enter_running_balances, in_currency_chain, linked_parent, remove_row,
)
from app.services.transaction_fees import (
    create_fee_transaction, resolve_fee_lines, sync_fees_after_update,
)
from app.services.transaction_schemas import (
    ExecutionItem, FeeLine, TransactionCreate, TransactionUpdate,
)
from app.services.transaction_update_steps import (
    SETTLEMENT_FIELDS, apply_balance_eur_delta_in_place, move_balance_eur_to_new_date,
    move_wallet_after_update, sync_currency_chain,
)

__all__ = [
    "ExecutionItem", "FeeLine", "TransactionCreate", "TransactionUpdate",
    "get_transaction", "list_transactions", "trigger_snapshot_recompute",
    "create_transaction_core", "update_transaction_core", "delete_transaction_core",
]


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


async def trigger_snapshot_recompute(portfolio_id: int, from_date: Date, queries: Queries) -> None:
    """portfolio_id is intentionally unused — compute_daily_snapshots_all_users recomputes
    ALL portfolios regardless (unchanged behavior, not addressed in this step)."""
    await queries.enqueue("compute_daily_snapshots_all_users", payload=from_date.isoformat().encode())


async def _broker_in_portfolio(db: AsyncSession, account_id: int, portfolio_id: int) -> Broker:
    """Verify account ownership: the broker must exist and belong to the portfolio."""
    acct_result = await db.execute(select(Broker).where(Broker.id == account_id))
    account = acct_result.scalar_one_or_none()
    if account is None:
        raise api_error(400, "transaction.broker_not_found", "Broker not found")
    pa_result = await db.execute(
        select(PortfolioAccount).where(
            PortfolioAccount.broker_id == account.id,
            PortfolioAccount.portfolio_id == portfolio_id,
        )
    )
    if pa_result.scalar_one_or_none() is None:
        raise api_error(400, "transaction.broker_not_in_portfolio", "Broker does not belong to the specified portfolio")
    return account


async def _insert_row(db: AsyncSession, row: Transaction) -> None:
    """Adds a new row, flushed to get its id, then gives it its running balances (shifting
    every later row's) and moves its wallet (deposit, buy, sell, fee, dividend), see
    cash_service."""
    db.add(row)
    await db.flush()
    await enter_running_balances(db, row)
    await apply_transaction_cash(db, row)


def _fractional_execution(tx: Transaction, exec_item: ExecutionItem) -> Transaction:
    """The sibling row of one additional execution of tx's fractional order: tx's account,
    asset, operation and wallet, the execution's own date, quantity, price and rate."""
    rate = exec_item.exchange_rate
    return Transaction(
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


async def create_transaction_core(body: TransactionCreate, db: AsyncSession) -> Transaction:
    """Everything create_transaction does up to (but not including) commit/refresh/snapshot
    trigger. Extracted so the bulk-import feature can call this once per row inside a single
    atomic DB transaction — calling the route function N times would commit each row
    individually, making an all-or-nothing rollback across the whole import impossible.
    """
    account = await _broker_in_portfolio(db, body.account_id, body.portfolio_id)
    fee_lines = await resolve_fee_lines(db, body.fees, body.type, body.operation, body.currency)
    check_forex_position_allowed(account, body.ticker, body.type)
    cash_currency = settlement_currency(account, body.currency, body.type, body.ticker, body.operation)

    tx = Transaction(**body.model_dump(exclude={"fees", "additional_executions"}), cash_currency=cash_currency)
    await _insert_row(db, tx)

    # Fractional sibling executions get the same balances as any new row, including the shift
    # of every later row's balance: a backfilled multi-execution order must move them by each
    # execution, not just the first.
    for exec_item in body.additional_executions:
        await _insert_row(db, _fractional_execution(tx, exec_item))

    # Linked fee rows, each on its own FRAIS.* product (never the parent asset's ticker) so
    # fee_type is derived uniformly from the product.
    for ticker, amount, currency in fee_lines:
        await create_fee_transaction(db, tx, ticker, amount, currency)

    return tx


async def update_transaction_core(tx: Transaction, body: TransactionUpdate, db: AsyncSession) -> Transaction:
    """Everything update_transaction does up to (but not including) commit/refresh/snapshot
    trigger — same extraction rationale as create_transaction_core, applied consistently so
    the router stays a thin wrapper for every mutating endpoint, not just create."""
    old_total_eur = tx.total_amount_eur
    old_total = tx.total_amount
    old_currency = tx.currency
    old_date = tx.date
    old_rate = tx.exchange_rate
    parent = await linked_parent(db, tx)
    old_in_chain = in_currency_chain(tx, parent)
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
    settlement_changed = any(f in updates and updates[f] != getattr(tx, f) for f in SETTLEMENT_FIELDS)

    for field, value in updates.items():
        setattr(tx, field, value)

    # Recompute derived fields if price/qty/rate changed
    if amounts_changed:
        tx.unit_price_eur = tx.unit_price * tx.exchange_rate
        tx.total_amount = tx.quantity * tx.unit_price
        tx.total_amount_eur = tx.total_amount * tx.exchange_rate

    if date_changed:
        await move_balance_eur_to_new_date(db, tx, old_date, old_total_eur)
    else:
        await apply_balance_eur_delta_in_place(db, tx, old_total_eur)

    await move_wallet_after_update(db, tx, settlement_changed, old_wallet, old_wallet_amount)
    await sync_currency_chain(db, tx, parent, old_currency, old_total, old_date, old_in_chain, date_changed)

    if body.fees is not None:
        await sync_fees_after_update(db, tx, body.fees, old_rate)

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
        await remove_row(db, sibling)

    # Explicitly delete linked fee transactions (brokerage/TTF) so their cash and running
    # balances are reversed too
    children_result = await db.execute(
        select(Transaction).where(Transaction.linked_transaction_id == tx.id)
    )
    for child in children_result.scalars().all():
        await remove_row(db, child)

    await remove_row(db, tx)

    return portfolio_id, tx_date
