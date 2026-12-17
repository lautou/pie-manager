# SPDX-License-Identifier: AGPL-3.0-or-later
"""Linked fees of a transaction (issue #173): validating the fee lines of a create or update,
creating each one as its own Frais row with its running balances and cash impact, and syncing
an edited transaction's fees to a new list without rewriting the unchanged ones."""
from __future__ import annotations

from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import api_error
from app.models import Transaction, Broker, Product
from app.services.cash_service import apply_transaction_cash, settlement_currency
from app.services.price_service import r2
from app.services.transaction_balances import (
    no_neg_zero, prev_balance_currency, prev_balance_eur, propagate_balance_currency_delta,
    propagate_balance_eur_delta, remove_row, tracks_currency_balance,
)
from app.services.transaction_schemas import FeeLine


# The two fee products the transaction form has always been able to use without the user
# creating them first: no migration seeds them, so a fresh install gets them on first use,
# exactly as before issue #173 (when their tickers were hard-coded here).
_STANDARD_FEE_PRODUCTS = {
    "FRAIS.COURTAGE.EUR": ("Frais de courtage EUR", "Courtage"),
    "FRAIS.TTF.EUR": ("Taxe sur les transactions financières", "TTF"),
}


async def resolve_fee_lines(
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


async def create_fee_transaction(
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
    prev_fee_balance = await prev_balance_eur(db, fee_tx.account_id, fee_tx.portfolio_id, fee_tx.date, fee_tx.id)
    if prev_fee_balance is not None:
        fee_tx.balance_eur = no_neg_zero(r2(prev_fee_balance - fee_eur))
        if fee_currency == "EUR":
            fee_tx.balance_currency = fee_tx.balance_eur
        elif tracks_currency_balance(fee_tx, tx):
            prev_curr = await prev_balance_currency(
                db, fee_tx.account_id, fee_tx.portfolio_id, fee_currency, fee_tx.date, fee_tx.id,
            )
            if prev_curr is not None:
                fee_tx.balance_currency = no_neg_zero(r2(prev_curr - fee_amount))
    await apply_transaction_cash(db, fee_tx)
    # Retroactive update: a fee entered for a backfilled past transaction must shift the
    # running balance_eur/balance_currency of every already-existing later transaction too —
    # same as the main transaction's own propagation in the caller. Without this, a fee
    # recorded for a date earlier than transactions already in the ledger silently never
    # reaches their displayed "Contrevaleur solde EUR".
    await propagate_balance_eur_delta(db, fee_tx.account_id, fee_tx.portfolio_id, fee_tx.date, fee_tx.id, -fee_eur)
    if fee_currency != "EUR" and tracks_currency_balance(fee_tx, tx):
        await propagate_balance_currency_delta(
            db, fee_tx.account_id, fee_tx.portfolio_id, fee_currency, fee_tx.date, fee_tx.id, -fee_amount,
        )
    return fee_tx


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
        await remove_row(db, fee_tx)
    if existing:
        await db.flush()
    for ticker, amount, currency in to_create:
        await create_fee_transaction(db, tx, ticker, amount, currency)


async def sync_fees_after_update(
    db: AsyncSession, tx: Transaction, fees: list[FeeLine], old_rate: float
) -> None:
    """Syncs linked fees to the edited list. Skipped for a fractional sibling (it never owns
    fees) or a fractional parent with siblings (fees managed at order creation)."""
    has_siblings = (await db.execute(
        select(Transaction.id).where(Transaction.fractional_parent_id == tx.id).limit(1)
    )).scalar_one_or_none() is not None
    if tx.fractional_parent_id is None and not has_siblings:
        lines = await resolve_fee_lines(db, fees, tx.type, tx.operation, tx.currency)
        await _sync_linked_fees(db, tx, lines, rate_changed=tx.exchange_rate != old_rate)
