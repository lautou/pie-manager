# SPDX-License-Identifier: AGPL-3.0-or-later
"""The steps update_transaction_core runs on an edited row: moving its balance_eur to a new
date or shifting it in place, settling its wallet, and keeping the balance_currency chains in
line (issue #213)."""
from __future__ import annotations

from typing import Optional
from datetime import date as Date

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Transaction, Broker
from app.services.cash_service import check_forex_position_allowed, move_wallet, settlement_currency, wallet_amount
from app.services.price_service import r2
from app.services.transaction_balances import (
    contributes_to_ledger, in_currency_chain, no_neg_zero, prev_balance_currency, prev_balance_eur,
    propagate_balance_currency_delta, propagate_balance_eur_delta,
)


SETTLEMENT_FIELDS = ("currency", "ticker", "type", "operation")


async def move_wallet_after_update(
    db: AsyncSession, tx: Transaction, settlement_changed: bool, old_wallet: Optional[str], old_amount: float,
) -> None:
    """Brings the wallets in line with an edited row. The row keeps the wallet it recorded
    unless a field deciding the wallet really changed (decision 23 of issue #186): adding a
    wallet to the broker later must not move an old row to it. Same wallet: only the amount
    difference moves; another wallet: the old one is reversed, the new one moved. A row edited
    into a forex position gets the same check as a new one (check_forex_position_allowed)."""
    new_wallet = old_wallet
    if settlement_changed:
        broker = await db.get(Broker, tx.account_id)
        check_forex_position_allowed(broker, tx.ticker, tx.type)
        new_wallet = settlement_currency(broker, tx.currency, tx.type, tx.ticker, tx.operation)
    tx.cash_currency = new_wallet
    new_amount = wallet_amount(new_wallet, tx.total_amount, tx.total_amount_eur)
    if new_wallet == old_wallet:
        await move_wallet(db, tx.portfolio_id, tx.account_id, new_wallet, r2(new_amount - old_amount))
    else:
        await move_wallet(db, tx.portfolio_id, tx.account_id, old_wallet, -old_amount)
        await move_wallet(db, tx.portfolio_id, tx.account_id, new_wallet, new_amount)


async def sync_currency_chain(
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
    new_in_chain = in_currency_chain(tx, parent)
    moved = (date_changed or old_currency != tx.currency or old_in_chain != new_in_chain
             or old_total != tx.total_amount)
    if moved and old_in_chain and old_total != 0:
        await propagate_balance_currency_delta(
            db, tx.account_id, tx.portfolio_id, old_currency, old_date, tx.id, -old_total,
        )
    if moved and new_in_chain and tx.total_amount != 0:
        await propagate_balance_currency_delta(
            db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id, tx.total_amount,
        )
    if tx.currency == "EUR":
        return  # follows balance_eur
    if not new_in_chain:
        if moved:
            tx.balance_currency = None
        return
    if tx.balance_currency is None or date_changed or old_currency != tx.currency or not old_in_chain:
        prev = await prev_balance_currency(db, tx.account_id, tx.portfolio_id, tx.currency, tx.date, tx.id)
        tx.balance_currency = None if prev is None else no_neg_zero(r2(prev + tx.total_amount))
    elif old_total != tx.total_amount:
        tx.balance_currency = no_neg_zero(r2(tx.balance_currency + tx.total_amount - old_total))


async def move_balance_eur_to_new_date(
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
    # CURRENT operation (not an old/new split) — same rigor the ledger already
    # applies to tx_type/ticker changes; see contributes_to_ledger.
    if old_total_eur != 0 and contributes_to_ledger(tx.operation):
        await propagate_balance_eur_delta(
            db, tx.account_id, tx.portfolio_id, old_date, tx.id, -old_total_eur,
            synchronize_session=False,
        )

    # Recalculate this tx's balance_eur at its new date position. A free share
    # Attribution never gets one (see contributes_to_ledger) — always None.
    tx.balance_eur = None
    tx.balance_currency = None
    if contributes_to_ledger(tx.operation):
        prev_balance = await prev_balance_eur(db, tx.account_id, tx.portfolio_id, tx.date, tx.id)
        if prev_balance is not None:
            tx.balance_eur = no_neg_zero(r2(prev_balance + tx.total_amount_eur))
            if tx.currency == "EUR":
                tx.balance_currency = tx.balance_eur

    # Apply the new position: add this tx's amount to all transactions after it.
    # Propagate regardless of tx.balance_eur — downstream running balances must shift
    # even when the moved tx itself has no prior to derive its own balance from.
    if tx.total_amount_eur != 0 and contributes_to_ledger(tx.operation):
        await propagate_balance_eur_delta(
            db, tx.account_id, tx.portfolio_id, tx.date, tx.id, tx.total_amount_eur,
            synchronize_session=False,
        )


async def apply_balance_eur_delta_in_place(db: AsyncSession, tx: Transaction, old_total_eur: float) -> None:
    """An edit that keeps the date: shifts the row's own balance and every later row's by
    the change in its EUR amount (filling a still-missing balance first)."""
    # Auto-calculate balance_eur when still null (e.g. transaction created before this fix).
    # Built from the row's new amount, so the delta below must not be added to it again.
    filled_balance = False
    if tx.balance_eur is None and contributes_to_ledger(tx.operation):
        prev_balance = await prev_balance_eur(db, tx.account_id, tx.portfolio_id, tx.date, tx.id)
        if prev_balance is not None:
            tx.balance_eur = no_neg_zero(r2(prev_balance + tx.total_amount_eur))
            filled_balance = True
            if tx.currency == "EUR" and tx.balance_currency is None:
                tx.balance_currency = tx.balance_eur

    delta = tx.total_amount_eur - old_total_eur

    # A free share Attribution never touches any running balance or the account
    # cash balance (see contributes_to_ledger) — skip the whole block, using
    # CURRENT operation (same rigor already applied to tx_type/ticker changes).
    if delta != 0 and contributes_to_ledger(tx.operation):
        # Update balance_eur of this transaction itself, unless just built from its new amount
        if tx.balance_eur is not None and not filled_balance:
            tx.balance_eur = no_neg_zero(r2(tx.balance_eur + delta))
            if tx.currency == "EUR":
                tx.balance_currency = tx.balance_eur

        # Retroactive update: propagate the delta to all SUBSEQUENT transactions
        await propagate_balance_eur_delta(
            db, tx.account_id, tx.portfolio_id, tx.date, tx.id, delta,
            synchronize_session=False,
        )
