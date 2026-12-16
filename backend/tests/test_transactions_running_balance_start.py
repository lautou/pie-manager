# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Where a running balance (balance_eur, balance_currency) starts (issue #209).

A row with no earlier row in its chain starts it from zero: the first rows of a brand-new
account, or a backfill dated before an account's first row. A row whose earlier rows all
lack a balance (legacy data recorded before balances were tracked) has nothing to build on
and keeps a null balance, whatever path creates or edits it.
"""
from datetime import date

import pytest
from sqlalchemy import select

from app.models.broker import Broker
from app.models.portfolio import Portfolio
from app.models.portfolio_account import PortfolioAccount
from app.models.product import Product
from app.models.transaction import Transaction

USD_RATE = 0.9


async def _account(db, suffix, currency="USD", cash_currencies=None):
    portfolio = Portfolio(name=f"Start-{suffix}")
    broker = Broker(name=f"StartBroker-{suffix}", currency=currency, cash_currencies=cash_currencies)
    db.add_all([portfolio, broker])
    await db.flush()
    db.add(PortfolioAccount(portfolio_id=portfolio.id, broker_id=broker.id))
    for ticker, cur, kind, category in (
        ("LIQUIDITE.USD", "USD", "Cash", "Actif"),
        ("LIQUIDITE.EURO", "EUR", "Cash", "Actif"),
        ("STKU.START", "USD", "Action", "Actif"),
        ("FRAIS.COURTAGE.USD", "USD", None, "Frais"),
    ):
        if await db.get(Product, ticker) is None:
            db.add(Product(ticker=ticker, name=ticker, category=category, instrument_type=kind, currency=cur,
                           fee_type="Courtage" if category == "Frais" else None))
    await db.flush()
    return portfolio.id, broker.id


def _row(pid, aid, d, ticker, currency, amount, *, balance_eur=None, balance_currency=None,
         operation=None, cash_currency=None, rate=1.0):
    """A row stored directly, as legacy data would be: amount in `currency`, quantity 1."""
    return Transaction(
        portfolio_id=pid, account_id=aid, date=d, type="Actif", ticker=ticker, operation=operation,
        currency=currency, exchange_rate=rate, quantity=amount, unit_price=1.0, unit_price_eur=rate,
        total_amount=amount, total_amount_eur=amount * rate, balance_eur=balance_eur,
        balance_currency=balance_currency, cash_currency=cash_currency or currency,
    )


def _body(pid, aid, ticker, qty, price, d="2026-03-02", currency="USD", **extra):
    return {
        "portfolio_id": pid, "account_id": aid, "date": d, "type": "Actif", "ticker": ticker,
        "currency": currency, "exchange_rate": USD_RATE if currency == "USD" else 1.0,
        "quantity": qty, "unit_price": price, **extra,
    }


async def _post(client, body):
    r = await client.post("/api/transactions/", json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def _rows(db, aid):
    rows = (await db.execute(
        select(Transaction).where(Transaction.account_id == aid).order_by(Transaction.date, Transaction.id)
    )).scalars().all()
    for row in rows:
        await db.refresh(row)
    return rows


def _balances(rows):
    return [(row.balance_eur, row.balance_currency) for row in rows]


# ── Chains starting from zero ─────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_a_new_account_starts_both_running_balances(client, db_session):
    """Deposit, buy and its linked fee on a fresh USD account all get balances."""
    pid, aid = await _account(db_session, id(db_session))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    await _post(client, _body(pid, aid, "STKU.START", -2, 100, operation="Achat",
                              fees=[{"ticker": "FRAIS.COURTAGE.USD", "amount": 1}]))
    assert _balances(await _rows(db_session, aid)) == [(900, 1000), (720, 800), (719.1, 799)]


@pytest.mark.asyncio
async def test_a_backfill_before_the_first_row_starts_the_chain_and_shifts_later_rows(client, db_session):
    pid, aid = await _account(db_session, id(db_session))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 1000, 1, d="2026-03-01"))
    await _post(client, _body(pid, aid, "LIQUIDITE.USD", 50, 1, d="2026-02-01"))
    assert _balances(await _rows(db_session, aid)) == [(45, 50), (945, 1050)]


@pytest.mark.asyncio
async def test_an_earlier_share_grant_does_not_hold_the_chain_back(client, db_session):
    """An Attribution never carries a balance, so it is no reason to keep the next row null."""
    pid, aid = await _account(db_session, id(db_session))
    db_session.add(_row(pid, aid, date(2026, 1, 5), "STKU.START", "USD", -3, operation="Attribution",
                        cash_currency="USD"))
    await db_session.flush()
    created = await _post(client, _body(pid, aid, "LIQUIDITE.USD", 200, 1))
    assert (created["balance_eur"], created["balance_currency"]) == (180, 200)


@pytest.mark.asyncio
async def test_a_usd_trade_settled_in_eur_does_not_hold_a_new_usd_chain_back(client, db_session):
    """A USD row whose money moved in EUR is outside the USD chain (issue #186): the first USD
    deposit after the broker gets a USD wallet starts that chain from zero."""
    pid, aid = await _account(db_session, id(db_session), currency="EUR", cash_currencies=["USD"])
    db_session.add(_row(pid, aid, date(2026, 1, 5), "STKU.START", "USD", -100, rate=USD_RATE,
                        balance_eur=-90, cash_currency="EUR"))
    await db_session.flush()
    created = await _post(client, _body(pid, aid, "LIQUIDITE.USD", 200, 1))
    assert (created["balance_eur"], created["balance_currency"]) == (90, 200)


# ── Legacy rows without a balance: nothing to build on ────────────────────────

@pytest.mark.asyncio
async def test_rows_after_a_legacy_row_without_balance_stay_null(client, db_session):
    """Main row, fractional execution and linked fee all keep null balances."""
    pid, aid = await _account(db_session, id(db_session))
    db_session.add(_row(pid, aid, date(2025, 1, 1), "LIQUIDITE.USD", "USD", 1000, rate=USD_RATE))
    await db_session.flush()
    await _post(client, _body(pid, aid, "STKU.START", -2, 100, operation="Achat",
                              fees=[{"ticker": "FRAIS.COURTAGE.USD", "amount": 1}],
                              additional_executions=[{"date": "2026-03-02", "quantity": -1, "unit_price": 101,
                                                      "exchange_rate": USD_RATE}]))
    assert _balances(await _rows(db_session, aid)) == [(None, None)] * 4


@pytest.mark.asyncio
async def test_usd_rows_after_a_legacy_usd_row_keep_a_null_usd_balance(client, db_session):
    """Here the EUR chain is known but the USD one isn't: balance_eur is built, balance_currency
    stays null for the main row, its fractional execution and its linked fee."""
    pid, aid = await _account(db_session, id(db_session))
    db_session.add(_row(pid, aid, date(2025, 1, 1), "LIQUIDITE.USD", "USD", 1000, rate=USD_RATE, balance_eur=900))
    await db_session.flush()
    await _post(client, _body(pid, aid, "STKU.START", -2, 100, operation="Achat",
                              fees=[{"ticker": "FRAIS.COURTAGE.USD", "amount": 1}],
                              additional_executions=[{"date": "2026-03-02", "quantity": -1, "unit_price": 101,
                                                      "exchange_rate": USD_RATE}]))
    rows = (await _rows(db_session, aid))[1:]
    assert [row.balance_currency for row in rows] == [None] * 3
    assert [row.balance_eur for row in rows] == pytest.approx([720, 629.1, 628.2])


@pytest.mark.asyncio
async def test_moving_a_row_behind_a_legacy_row_leaves_it_without_balance(client, db_session):
    pid, aid = await _account(db_session, id(db_session), currency="EUR")
    db_session.add(_row(pid, aid, date(2025, 1, 1), "LIQUIDITE.EURO", "EUR", 100))
    moved = _row(pid, aid, date(2025, 3, 1), "LIQUIDITE.EURO", "EUR", 50, balance_eur=50, balance_currency=50)
    db_session.add(moved)
    await db_session.flush()
    r = await client.put(f"/api/transactions/{moved.id}", json={"date": "2025-02-01"})
    assert r.status_code == 200, r.text
    assert (r.json()["balance_eur"], r.json()["balance_currency"]) == (None, None)


@pytest.mark.asyncio
async def test_editing_the_amount_of_a_row_after_a_legacy_row_keeps_it_null(client, db_session):
    pid, aid = await _account(db_session, id(db_session), currency="EUR")
    db_session.add(_row(pid, aid, date(2025, 1, 1), "LIQUIDITE.EURO", "EUR", 100))
    edited = _row(pid, aid, date(2025, 3, 1), "LIQUIDITE.EURO", "EUR", 50)
    db_session.add(edited)
    await db_session.flush()
    r = await client.put(f"/api/transactions/{edited.id}", json={"quantity": 70})
    assert r.status_code == 200, r.text
    assert (r.json()["balance_eur"], r.json()["balance_currency"]) == (None, None)


@pytest.mark.asyncio
async def test_editing_a_usd_row_after_a_legacy_usd_row_keeps_its_usd_balance_null(client, db_session):
    pid, aid = await _account(db_session, id(db_session))
    db_session.add(_row(pid, aid, date(2025, 1, 1), "LIQUIDITE.USD", "USD", 1000, rate=USD_RATE, balance_eur=900))
    edited = _row(pid, aid, date(2025, 3, 1), "LIQUIDITE.USD", "USD", 50, rate=USD_RATE, balance_eur=945)
    db_session.add(edited)
    await db_session.flush()
    r = await client.put(f"/api/transactions/{edited.id}", json={})
    assert r.status_code == 200, r.text
    assert (r.json()["balance_eur"], r.json()["balance_currency"]) == (945, None)


# ── Editing a row whose balance gets filled in ────────────────────────────────

@pytest.mark.asyncio
async def test_filling_a_null_balance_while_changing_the_amount_counts_the_change_once(client, db_session):
    """The filled balance is built from the new amount: the amount change isn't added again."""
    pid, aid = await _account(db_session, id(db_session), currency="EUR")
    db_session.add(_row(pid, aid, date(2025, 1, 1), "LIQUIDITE.EURO", "EUR", 100, balance_eur=100, balance_currency=100))
    edited = _row(pid, aid, date(2025, 3, 1), "LIQUIDITE.EURO", "EUR", 50)
    db_session.add(edited)
    await db_session.flush()
    r = await client.put(f"/api/transactions/{edited.id}", json={"quantity": 70})
    assert r.status_code == 200, r.text
    assert (r.json()["balance_eur"], r.json()["balance_currency"]) == (170, 170)
