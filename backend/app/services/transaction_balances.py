# SPDX-License-Identifier: AGPL-3.0-or-later
"""Running balances of the transaction ledger: the balance_eur chain of an account and the
balance_currency chain of each of its currencies. Finding the balance a row builds on,
shifting every later row by an amount, entering a new row into both chains and taking a
deleted one out of them (see CLAUDE.md's "Transaction running-balance display")."""
from __future__ import annotations

from typing import Optional
from datetime import date as Date

from sqlalchemy import select, func as sa_func, cast, Numeric, update as sa_update, case as sa_case
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Transaction
from app.services.cash_service import apply_transaction_cash
from app.services.price_service import r2


def no_neg_zero(v: float) -> float:
    """Normalize IEEE 754 negative zero (-0.0) to positive zero."""
    return v + 0.0


def contributes_to_ledger(operation: Optional[str]) -> bool:
    """False for a free share Attribution — it never moves any cash or running-balance
    ledger even though total_amount_eur may carry a recorded fair-value cost basis for
    WACOP (pv_service.py). True for everything else (Achat/Vente/None for Frais/Revenu).

    Uses the transaction's CURRENT operation value everywhere (not an old/new split) —
    same level of rigor the ledger already applies to tx_type/ticker changes. Reclassifying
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
    which never carries a balance (see contributes_to_ledger)."""
    return [
        Transaction.account_id == account_id,
        Transaction.portfolio_id == portfolio_id,
        Transaction.operation.is_distinct_from("Attribution"),
    ]


async def prev_balance_eur(
    db: AsyncSession, account_id: int, portfolio_id: int, before_date: Date, before_id: int,
) -> Optional[float]:
    """The balance_eur to build on for a row at (before_date, before_id) on this account.
    Shared by every "find the running balance to build on top of" lookup of the ledger
    (create, fractional siblings, auto-created fees, and update's date-move/backfill paths)."""
    return await _prev_balance(
        db, Transaction.balance_eur, _ledger_scope(account_id, portfolio_id), before_date, before_id,
    )


async def prev_balance_currency(
    db: AsyncSession, account_id: int, portfolio_id: int, currency: str, before_date: Date, before_id: int,
) -> Optional[float]:
    """Same as prev_balance_eur, but for the per-currency balance_currency chain (only
    relevant for non-EUR transactions, since EUR balance_currency always equals balance_eur).
    Its ledger holds the rows in that currency whose money moved in that currency (see
    tracks_currency_balance, fees included since some are tracked whatever wallet paid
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


async def propagate_balance_eur_delta(
    db: AsyncSession, account_id: int, portfolio_id: int, after_date: Date, after_id: int, delta: float,
    *, synchronize_session: bool | str | None = None,
) -> None:
    """Adds `delta` to balance_eur of every transaction on this account strictly after
    (after_date, after_id) — i.e. date > after_date, or same date with a higher id — never the
    row after_id itself: a row whose date just moved later sits after its own old position,
    and its own balance is recomputed by the caller. Callers
    already guard on `delta != 0`/`contributes_to_ledger` before calling, so this issues the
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
            Transaction.id != after_id,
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


def tracks_currency_balance(tx: Transaction, parent: Optional[Transaction] = None) -> bool:
    """Whether a non-EUR row feeds its currency's balance_currency chain: only when money in
    that currency really moved (issue #186), so a USD trade the broker settled in EUR shows no
    phantom USD balance. That is: its own wallet moved, or it is a forex-position row
    (cash_currency None), or it is a fee the forex adjustment takes from that currency's
    position (an unlinked fee, or one linked to a forex-position row: see
    price_service.get_forex_position_adjustments)."""
    if tx.cash_currency is None or tx.cash_currency == tx.currency:
        return True
    return tx.type == "Frais" and (parent is None or parent.ticker.endswith("EUR=X"))


async def linked_parent(db: AsyncSession, tx: Transaction) -> Optional[Transaction]:
    if tx.linked_transaction_id is None:
        return None
    return await db.get(Transaction, tx.linked_transaction_id)


async def propagate_balance_currency_delta(
    db: AsyncSession, account_id: int, portfolio_id: int, currency: str, after_date: Date, after_id: int,
    delta: float,
) -> None:
    """Adds `delta` (native currency units) to balance_currency of every later transaction in
    `currency` on this account — the non-EUR counterpart of propagate_balance_eur_delta,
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


def in_currency_chain(tx: Transaction, parent: Optional[Transaction]) -> bool:
    """Whether a row feeds a balance_currency chain of its own: a non-EUR row that moves a
    ledger (not an Attribution) and whose money moved in its currency. An EUR row's
    balance_currency just mirrors balance_eur."""
    return tx.currency != "EUR" and contributes_to_ledger(tx.operation) and tracks_currency_balance(tx, parent)


async def remove_row(db: AsyncSession, row: Transaction) -> None:
    """Exact reverse of creating `row`: gives its wallet back what it moved, shifts every
    later running balance back by its amount (issue #213), then deletes it."""
    await apply_transaction_cash(db, row, -1)
    if contributes_to_ledger(row.operation):
        await propagate_balance_eur_delta(
            db, row.account_id, row.portfolio_id, row.date, row.id, -row.total_amount_eur,
            synchronize_session=False,
        )
    if in_currency_chain(row, await linked_parent(db, row)):
        await propagate_balance_currency_delta(
            db, row.account_id, row.portfolio_id, row.currency, row.date, row.id, -row.total_amount,
        )
    await db.delete(row)


async def enter_running_balances(db: AsyncSession, tx: Transaction, parent: Optional[Transaction] = None) -> None:
    """Gives a newly added row its running balances and shifts the later rows' by its amount.

    balance_eur continues the account's chain (set unless given); balance_currency mirrors it
    on an EUR row and continues the currency's own chain on a non-EUR row (`parent`, the row a
    linked fee belongs to, decides whether that fee feeds the chain: see
    tracks_currency_balance). A free share Attribution never gets one: it moved no cash, even
    though total_amount_eur may carry a recorded fair-value cost basis for WACOP (see
    contributes_to_ledger); it displays "—".

    The shift covers a row entered after the fact (a missing fee, a backfilled trade): every
    later balance must move by the same amount, even when the row itself has nothing to build
    its own balance on (legacy rows before it), like an edit or a deletion.
    """
    if not contributes_to_ledger(tx.operation):
        return
    if tx.balance_eur is None:
        prev_balance = await prev_balance_eur(db, tx.account_id, tx.portfolio_id, tx.date, tx.id)
        if prev_balance is not None:
            tx.balance_eur = no_neg_zero(r2(prev_balance + tx.total_amount_eur))
            if tx.currency == "EUR" and tx.balance_currency is None:
                tx.balance_currency = tx.balance_eur
            # total_amount = quantity × unit_price in the row's own currency
            elif tx.balance_currency is None and tracks_currency_balance(tx, parent):
                prev_curr_balance = await prev_balance_currency(
                    db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id,
                )
                if prev_curr_balance is not None:
                    tx.balance_currency = no_neg_zero(r2(prev_curr_balance + tx.total_amount))

    if tx.total_amount_eur != 0:
        await propagate_balance_eur_delta(db, tx.account_id, tx.portfolio_id, tx.date, tx.id, tx.total_amount_eur)
    if tx.total_amount != 0 and in_currency_chain(tx, parent):
        await propagate_balance_currency_delta(
            db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id, tx.total_amount,
        )


async def insert_row(db: AsyncSession, row: Transaction, parent: Optional[Transaction] = None) -> None:
    """Adds a new row (a trade, one of its fractional executions or a linked fee of `parent`),
    flushed to get its id, then gives it its running balances (shifting every later row's)
    and moves its wallet (deposit, buy, sell, fee, dividend), see cash_service. The exact
    counterpart of remove_row."""
    db.add(row)
    await db.flush()
    await enter_running_balances(db, row, parent)
    await apply_transaction_cash(db, row)
