# SPDX-License-Identifier: AGPL-3.0-or-later
"""
balance_currency on create: a non-EUR row (USD, JPYEUR=X) follows its own currency chain,
never copied from balance_eur, starting or extending it (fractional executions included)
unless given explicitly; a backdated row shifts only the later rows of its own chain, while
an EUR row keeps balance_currency equal to balance_eur.
"""
import pytest
from datetime import date, timedelta
from tests.account_setup import add_account

_TODAY = date.today().isoformat()
_LAST_WEEK = (date.today() - timedelta(days=7)).isoformat()


# ---------------------------------------------------------------------------
# A non-EUR row follows its own currency chain
# ---------------------------------------------------------------------------

async def test_create_transaction_non_eur_balance_currency_follows_its_own_chain(client, db_session):
    """
    A USD row after an EUR balance (418.36€): balance_eur continues the account's chain, while
    balance_currency is never copied from it and starts the USD chain instead (issue #209).
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"NonEurBal-{id(db_session)}", "IBKR", "USD")

    db_session.add(Product(ticker="AAPL.NONEUR", name="Apple", category="Actif", currency="USD"))
    db_session.add(Product(ticker="PREV.NONEUR", name="Prev", category="Actif", currency="EUR"))
    await db_session.flush()

    # Pre-existing transaction with a known balance_eur
    prev_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 1, 1), type="Actif",
        ticker="PREV.NONEUR", currency="EUR", exchange_rate=1.0,
        quantity=-1.0, unit_price=418.36, unit_price_eur=418.36,
        total_amount=-418.36, total_amount_eur=-418.36,
        balance_eur=418.36, balance_currency=418.36,
    )
    db_session.add(prev_tx)
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "AAPL.NONEUR",
        "currency": "USD",   # NOT EUR
        "exchange_rate": 0.92,
        "quantity": -5.0, "unit_price": 150.0,
    })
    assert r.status_code == 201
    data = r.json()
    # balance_eur was auto-calculated (prev + amount): 418.36 + (-5 x 150 x 0.92)
    assert data["balance_eur"] == pytest.approx(-271.64, abs=0.01)
    # balance_currency is NOT copied from balance_eur (non-EUR currency): it starts the USD
    # chain from zero (issue #209), in USD: -5 x 150
    assert data["balance_currency"] == pytest.approx(-750.0)


async def test_create_non_eur_transaction_auto_calculates_balance_currency(client, db_session):
    """
    When a non-EUR transaction is created and there is a previous transaction in
    the same currency with a known balance_currency, balance_currency is computed
    as prev_balance_currency + total_amount (in native currency).

    Scenario: JPYEUR=X — first purchase of 98400 JPY recorded with balance_currency
    (total JPY held = 4823150). Adding a withdrawal of 8760 JPY yields 4814390 JPY.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"JpyBal-{id(db_session)}", "Revolut")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    # Previous JPY purchase with a known balance_currency (4823150 JPY held)
    prev_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 5, 21), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.006215,
        quantity=98400.0, unit_price=1.0, unit_price_eur=0.006215,
        total_amount=98400.0, total_amount_eur=611.56,
        balance_currency=4823150.0, balance_eur=29760.18,
    )
    db_session.add(prev_tx)
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.005463,
        "quantity": -8760.0, "unit_price": 1.0,
    })
    assert r.status_code == 201
    data = r.json()

    # total_amount = -8760 × 1 = -8760 JPY
    # balance_currency = 4823150 + (-8760) = 4814390 JPY
    assert data["balance_currency"] == pytest.approx(4814390.0, abs=0.01)
    # balance_eur is also computed: 29760.18 + (-8760 x 0.005463 = -47.86)
    assert data["balance_eur"] == pytest.approx(29712.32, abs=0.01)


async def test_create_non_eur_transaction_no_prev_currency_balance_leaves_none(client, db_session):
    """
    When earlier rows of the same currency exist but none has a known balance_currency
    (legacy data), balance_currency stays null — there is nothing to build on (issue #209).
    """
    from app.models.transaction import Transaction as TxModel
    from app.models.product import Product

    uid, aid, _ = await add_account(db_session, f"JpyNoPrev-{id(db_session)}", "Revolut2")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()
    db_session.add(TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 1, 1), type="Actif", ticker="JPYEUR=X",
        currency="JPY", exchange_rate=0.006, quantity=1000.0, unit_price=1.0, unit_price_eur=0.006,
        total_amount=1000.0, total_amount_eur=6.0, balance_eur=6.0, balance_currency=None,
    ))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006215,
        "quantity": 98400.0, "unit_price": 1.0,
    })
    assert r.status_code == 201
    # Only a legacy JPY row without balance before it → balance_currency stays null
    assert r.json()["balance_currency"] is None


async def test_create_backdated_non_eur_row_without_own_balance_still_shifts_later_rows(client, db_session):
    """A backdated JPY row that gets no balance_currency of its own (only a legacy row without
    one before it) still moved JPY: every later row of the chain shifts by its amount, as a
    linked fee, an edit and a deletion already do."""
    from app.models.transaction import Transaction as TxModel
    from app.models.product import Product

    uid, aid, _ = await add_account(db_session, f"JpyNoOwnBal-{id(db_session)}", "Revolut4")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    def jpy_row(d, qty, balance_eur, balance_currency):
        return TxModel(
            portfolio_id=uid, account_id=aid, date=d, type="Actif", ticker="JPYEUR=X",
            currency="JPY", exchange_rate=0.006, quantity=qty, unit_price=1.0, unit_price_eur=0.006,
            total_amount=qty, total_amount_eur=qty * 0.006, balance_eur=balance_eur,
            balance_currency=balance_currency,
        )

    legacy = jpy_row(date(2025, 1, 2), 3000.0, 18.0, None)
    later = jpy_row(date(2025, 3, 3), 500.0, 21.0, 7000.0)
    db_session.add_all([legacy, later])
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2025-02-03", "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006, "quantity": -1200.0, "unit_price": 1.0,
    })
    assert r.status_code == 201
    assert r.json()["balance_currency"] is None
    await db_session.refresh(later)
    assert later.balance_currency == pytest.approx(5800.0)


async def test_create_non_eur_with_explicit_balance_currency_skips_elif(client, db_session):
    """
    Non-EUR transaction where balance_currency is explicitly provided
    by the caller AND a previous balance_eur exists.

    In this case the elif (tx.balance_currency is None) is False, so the auto-computation
    is skipped and execution jumps directly to the retroactive update.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"JpyExplicit-{id(db_session)}", "Revolut4")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    # Previous transaction with known balance_eur (so prev_balance is not None)
    prev_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 5, 21), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.006215,
        quantity=98400.0, unit_price=1.0, unit_price_eur=0.006215,
        total_amount=98400.0, total_amount_eur=611.56,
        balance_currency=4823150.0, balance_eur=29760.18,
    )
    db_session.add(prev_tx)
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.005463,
        "quantity": -8760.0, "unit_price": 1.0,
        # Caller explicitly provides balance_currency → elif is skipped
        "balance_currency": 4814390.0,
    })
    assert r.status_code == 201
    data = r.json()
    # balance_currency is the explicit value, not auto-computed
    assert data["balance_currency"] == pytest.approx(4814390.0, abs=0.01)
    # balance_eur was still auto-computed from prev: 29760.18 - 47.86
    assert data["balance_eur"] == pytest.approx(29712.32, abs=0.01)


async def test_create_non_eur_fractional_sibling_auto_calculates_balance_currency(client, db_session):
    """
    Non-EUR fractional sibling gets balance_currency auto-computed from the
    previous same-currency balance (prev_sib_curr_balance is not None path).

    Scenario: JPYEUR=X fractional order — parent + 1 sibling execution.
    A prior JPY transaction has balance_currency=4823150. The parent gets -10000 JPY
    (balance_currency=4813150), the sibling gets -1000 JPY (balance_currency=4812150).
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"JpyFrac-{id(db_session)}", "Revolut5")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    # Prior JPY transaction providing the currency balance anchor
    anchor_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 5, 21), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.006215,
        quantity=98400.0, unit_price=1.0, unit_price_eur=0.006215,
        total_amount=98400.0, total_amount_eur=611.56,
        balance_currency=4823150.0, balance_eur=29760.18,
    )
    db_session.add(anchor_tx)
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.005463,
        "quantity": -10000.0, "unit_price": 1.0,
        "additional_executions": [
            {"date": _TODAY, "quantity": -1000.0, "unit_price": 1.0, "exchange_rate": 0.005463},
        ],
    })
    assert r.status_code == 201
    parent_id = r.json()["id"]
    # Parent: balance_currency = 4823150 + (-10000) = 4813150
    assert r.json()["balance_currency"] == pytest.approx(4813150.0, abs=0.01)

    # Sibling: balance_currency = 4813150 + (-1000) = 4812150
    from sqlalchemy import select
    sib_res = await db_session.execute(
        select(TxModel).where(TxModel.fractional_parent_id == parent_id)
    )
    sibling = sib_res.scalar_one()
    assert sibling.balance_currency == pytest.approx(4812150.0, abs=0.01)



# ---------------------------------------------------------------------------
# A backdated row shifts later rows of its own chain only
# ---------------------------------------------------------------------------

async def test_create_non_eur_retroactive_balance_currency_propagation(client, db_session):
    """
    Inserting a non-EUR transaction in the past retroactively updates balance_currency
    for all subsequent same-currency transactions.

    Scenario: later withdrawal of 8760 JPY already has balance_currency=4814390.
    Inserting an earlier withdrawal of 1000 JPY (total_amount=-1000) must shift the
    later balance by -1000 → 4813390.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"JpyRetro-{id(db_session)}", "Revolut3")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    # Later withdrawal already has a computed balance_currency
    later_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date.today(), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.005463,
        quantity=-8760.0, unit_price=1.0, unit_price_eur=0.005463,
        total_amount=-8760.0, total_amount_eur=-47.86,
        balance_currency=4814390.0, balance_eur=29712.32,
    )
    db_session.add(later_tx)
    await db_session.flush()
    later_id = later_tx.id

    # Insert an earlier transaction — should shift the later balance by -1000
    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _LAST_WEEK, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.005400,
        "quantity": -1000.0, "unit_price": 1.0,
        # Provide balance_currency explicitly so retroactive propagation is triggered
        "balance_currency": 4815390.0,
    })
    assert r.status_code == 201

    # Verify the later transaction's balance_currency was shifted by -1000
    from app.models.transaction import Transaction as TxModel2
    refreshed = await db_session.get(TxModel2, later_id)
    assert refreshed is not None
    await db_session.refresh(refreshed)
    assert refreshed.balance_currency == pytest.approx(4813390.0, abs=0.01)


async def test_create_eur_retroactive_balance_currency_propagation(client, db_session):
    """
    Inserting an EUR transaction in the past must shift balance_currency (not just
    balance_eur) for all subsequent EUR transactions on the same account — for an EUR
    row, balance_currency must always mirror balance_eur, including after a retroactive
    propagation. Regression test for _propagate_balance_eur_delta only touching
    balance_eur, leaving balance_currency stale (visible as the two columns silently
    diverging on a row dated after a backfilled transaction).
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"EurRetro-{id(db_session)}", "Revolut4")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    later_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date.today(), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=100.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=100.0, total_amount_eur=100.0,
        balance_eur=100.0, balance_currency=100.0,
    )
    db_session.add(later_tx)
    await db_session.flush()
    later_id = later_tx.id

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _LAST_WEEK, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -30.0, "unit_price": 1.0,
    })
    assert r.status_code == 201

    refreshed = await db_session.get(TxModel, later_id)
    await db_session.refresh(refreshed)
    assert refreshed.balance_eur == pytest.approx(70.0, abs=0.01)
    assert refreshed.balance_currency == pytest.approx(70.0, abs=0.01)


async def test_eur_propagation_does_not_shift_non_eur_sibling_balance_currency(client, db_session):
    """
    The balance_currency sync added to _propagate_balance_eur_delta is scoped to EUR
    rows only: a non-EUR transaction's balance_currency tracks its own native-currency
    chain and must stay untouched by an EUR-amount propagation, even though its
    balance_eur (the cross-currency view) does shift. Regression guard for the CASE's
    else_ branch.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"EurVsJpy-{id(db_session)}", "Revolut5")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    later_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date.today(), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.006,
        quantity=10000.0, unit_price=1.0, unit_price_eur=0.006,
        total_amount=10000.0, total_amount_eur=60.0,
        balance_eur=100.0, balance_currency=5000.0,
    )
    db_session.add(later_tx)
    await db_session.flush()
    later_id = later_tx.id

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _LAST_WEEK, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -30.0, "unit_price": 1.0,
    })
    assert r.status_code == 201

    refreshed = await db_session.get(TxModel, later_id)
    await db_session.refresh(refreshed)
    assert refreshed.balance_eur == pytest.approx(70.0, abs=0.01)
    assert refreshed.balance_currency == pytest.approx(5000.0, abs=0.01)
