# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Which transactions move an account's EUR cash wallet on create/update/delete: every plain
cash-affecting transaction does (deposits, stock trades, dividends); a forex position
(JPYEUR=X etc.) never does, only a EUR-denominated fee linked to one; and an Attribution is
cash-neutral and gets no running balance of its own.
"""
import pytest
from datetime import date
from tests.account_setup import add_account
from tests.helpers import eur_cash

_TODAY = date.today().isoformat()


# ---------------------------------------------------------------------------
# Every plain transaction moves the EUR cash wallet by total_amount_eur
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_transaction_updates_cash_balance(client, db_session):
    """
    Creating ANY transaction updates the account's EUR wallet by total_amount_eur.
    - LIQUIDITE.EURO deposit (+40€) → cash increases
    - Stock buy (-1500€) → cash decreases
    - Dividend (+40€) → cash increases
    This ensures Comptes + Dashboard liquidity reflect changes immediately.
    """
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"CashCreate-{id(db_session)}", "PEA", eur_balance=418.36)

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 40.0, "unit_price": 1.0,
    })
    assert r.status_code == 201

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(418.36 + 40.0, abs=0.01)


@pytest.mark.asyncio
async def test_delete_transaction_restores_cash_balance(client, db_session):
    """Deleting any transaction restores the EUR cash wallet (generic, not LIQUIDITE.EURO-specific)."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"LiqDelete-{id(db_session)}", "PEA", eur_balance=200.0)

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    r_create = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 100.0, "unit_price": 1.0,
    })
    assert r_create.status_code == 201
    tx_id = r_create.json()["id"]
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(300.0, abs=0.01)

    r_del = await client.delete(f"/api/transactions/{tx_id}")
    assert r_del.status_code == 204

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(200.0, abs=0.01)


@pytest.mark.asyncio
async def test_stock_buy_decreases_cash_balance(client, db_session):
    """Buying a stock (negative total_amount_eur) decreases the EUR cash wallet."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"LiqNonLiq-{id(db_session)}", "PEA", eur_balance=1000.0)

    db_session.add(Product(ticker="AAPL.LIQ", name="Apple", category="Actif", currency="USD"))
    await db_session.flush()

    await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "AAPL.LIQ",
        "currency": "USD", "exchange_rate": 0.92,
        "quantity": -5.0, "unit_price": 150.0,
    })

    # total_amount_eur = -5 × 150 × 0.92 = -690 EUR → cash decreases
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(1000.0 + (-5.0 * 150.0 * 0.92), abs=0.01)


@pytest.mark.asyncio
async def test_multiple_same_day_liquidite_transactions_cumulate(client, db_session):
    """
    Multiple LIQUIDITE.EURO transactions on the same day all update the EUR cash wallet.
    Adding +40€ then +160€ → balance increases by 200€ total.
    """
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"LiqMulti-{id(db_session)}", "PEA", eur_balance=100.0)

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid, "date": _TODAY,
        "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0, "quantity": 40.0, "unit_price": 1.0,
    })
    await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid, "date": _TODAY,
        "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0, "quantity": 160.0, "unit_price": 1.0,
    })

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(300.0, abs=0.01)



# ---------------------------------------------------------------------------
# Forex-position transactions (JPYEUR=X etc.) never move the EUR cash wallet
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_forex_position_buy_does_not_change_cash_balance(client, db_session):
    """
    Buying a currency-pair position (JPYEUR=X) must NOT change the EUR cash wallet:
    it's a conversion (EUR wallet -> JPY holding), not a real EUR cash flow. The
    EUR side is captured separately by a manually-entered LIQUIDITE.EUR transaction.
    """
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"ForexBuy-{id(db_session)}", "Revolut", eur_balance=100.0)

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006215,
        "quantity": 98400.0, "unit_price": 1.0,
    })
    assert r.status_code == 201

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(100.0, abs=0.01)


@pytest.mark.asyncio
async def test_create_forex_position_sell_does_not_change_cash_balance(client, db_session):
    """Selling a currency-pair position (negative quantity) also leaves the EUR cash wallet untouched."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"ForexSell-{id(db_session)}", "Revolut", eur_balance=42.0)

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.005463,
        "quantity": -8760.0, "unit_price": 1.0,
    })
    assert r.status_code == 201

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(42.0, abs=0.01)


@pytest.mark.asyncio
async def test_fractional_sibling_forex_position_does_not_change_cash_balance(client, db_session):
    """A fractional sibling execution on a forex-pair order also leaves the EUR cash wallet untouched."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"ForexSibling-{id(db_session)}", "Revolut", eur_balance=250.0)

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006215,
        "quantity": 50000.0, "unit_price": 1.0,
        "additional_executions": [
            {"date": _TODAY, "quantity": 67333.0, "unit_price": 1.0, "exchange_rate": 0.006218},
        ],
    })
    assert r.status_code == 201

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(250.0, abs=0.01)


@pytest.mark.asyncio
async def test_fee_linked_to_forex_position_still_changes_cash_balance(client, db_session):
    """
    A EUR-denominated fee (e.g. Revolut FX commission) linked to a JPYEUR=X buy
    is a real cash cost and must still reduce the EUR cash wallet, even though the
    parent transaction itself is a forex position (skipped for cash purposes).
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from sqlalchemy import select

    uid, aid, pa = await add_account(db_session, f"ForexFee-{id(db_session)}", "Revolut", eur_balance=100.0)

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    db_session.add(Product(ticker="FRAIS.COURTAGE.EUR", name="Frais courtage", category="Frais", currency="EUR", fee_type="Courtage"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006215,
        "quantity": 98400.0, "unit_price": 1.0,
        "fees": [{"ticker": "FRAIS.COURTAGE.EUR", "amount": 5.0}],
    })
    assert r.status_code == 201
    parent_id = r.json()["id"]

    result = await db_session.execute(
        select(TxModel).where(TxModel.linked_transaction_id == parent_id)
    )
    frais = result.scalars().all()
    assert len(frais) == 1
    assert frais[0].type == "Frais"
    assert frais[0].ticker == "FRAIS.COURTAGE.EUR"

    # The forex buy itself contributes nothing; only the 5€ fee reduces cash
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(100.0 - 5.0, abs=0.01)


@pytest.mark.asyncio
async def test_delete_forex_position_transaction_is_noop_on_cash_balance(client, db_session):
    """Deleting a forex-position transaction is symmetric: it never touched the EUR cash wallet, so removing it doesn't either."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"ForexDelete-{id(db_session)}", "Revolut", eur_balance=0.0)

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    r_create = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006215,
        "quantity": 98400.0, "unit_price": 1.0,
    })
    assert r_create.status_code == 201
    tx_id = r_create.json()["id"]
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(0.0, abs=0.01)

    r_del = await client.delete(f"/api/transactions/{tx_id}")
    assert r_del.status_code == 204

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(0.0, abs=0.01)


@pytest.mark.asyncio
async def test_update_forex_position_transaction_does_not_change_cash_balance(client, db_session):
    """Changing a forex-position transaction's quantity/rate must not affect the EUR cash wallet."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"ForexUpdate-{id(db_session)}", "Revolut", eur_balance=17.5)

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    r_create = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006215,
        "quantity": 100000.0, "unit_price": 1.0,
    })
    assert r_create.status_code == 201
    tx_id = r_create.json()["id"]
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(17.5, abs=0.01)

    r_update = await client.put(f"/api/transactions/{tx_id}", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.006200,
        "quantity": 150000.0, "unit_price": 1.0,
    })
    assert r_update.status_code == 200

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(17.5, abs=0.01)



# ---------------------------------------------------------------------------
# An Attribution is cash-neutral and carries no running balance
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_attribution_does_not_change_cash_balance_or_get_a_running_balance(client, db_session):
    """
    A free share Attribution's total_amount_eur may carry a recorded fair-value
    cost basis (used by WACOP), but no real cash changes hands: it must not touch
    the EUR cash wallet, and its own balance_eur/balance_currency must stay null so
    the UI displays "—" instead of a bogus running balance.
    """
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"AttribCreate-{id(db_session)}", "BourseDirect PEA", eur_balance=1000.0)

    db_session.add(Product(ticker="STKD.ATTRIB", name="Sample Luxury", category="Actif", instrument_type="Action", currency="EUR"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "STKD.ATTRIB",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -3.0, "unit_price": 500.0,
        "operation": "Attribution",
    })
    assert r.status_code == 201
    body = r.json()
    assert body["balance_eur"] is None
    assert body["balance_currency"] is None

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(1000.0, abs=0.01)


@pytest.mark.asyncio
async def test_fractional_sibling_attribution_does_not_get_a_running_balance(client, db_session):
    """A fractional sibling execution under an Attribution parent also stays cash-neutral."""
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from sqlalchemy import select

    uid, aid, pa = await add_account(db_session, f"AttribFrac-{id(db_session)}", "BourseDirect PEA", eur_balance=1000.0)

    db_session.add(Product(ticker="STKA.ATTRIB", name="Sample Gases", category="Actif", instrument_type="Action", currency="EUR"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "STKA.ATTRIB",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -2.0, "unit_price": 170.0,
        "operation": "Attribution",
        "additional_executions": [
            {"date": _TODAY, "quantity": -1.0, "unit_price": 170.0},
        ],
    })
    assert r.status_code == 201
    parent_id = r.json()["id"]

    siblings = (await db_session.execute(
        select(TxModel).where(TxModel.fractional_parent_id == parent_id)
    )).scalars().all()
    assert len(siblings) == 1
    assert siblings[0].balance_eur is None
    assert siblings[0].balance_currency is None

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(1000.0, abs=0.01)


@pytest.mark.asyncio
async def test_delete_attribution_transaction_is_noop_on_cash_balance(client, db_session):
    """Deleting an Attribution never touched the EUR cash wallet, so removing it doesn't either."""
    from app.models.product import Product

    initial_balance = 1000.0
    uid, aid, pa = await add_account(db_session, f"AttribDelete-{id(db_session)}", "BourseDirect PEA", eur_balance=initial_balance)

    db_session.add(Product(ticker="STKC.ATTRIB", name="Sample Electric", category="Actif", instrument_type="Action", currency="EUR"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "STKC.ATTRIB",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -5.0, "unit_price": 270.0,
        "operation": "Attribution",
    })
    assert r.status_code == 201
    tx_id = r.json()["id"]

    r_del = await client.delete(f"/api/transactions/{tx_id}")
    assert r_del.status_code == 204

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(initial_balance, abs=0.01)


@pytest.mark.asyncio
async def test_update_attribution_amount_does_not_change_cash_balance(client, db_session):
    """Changing an Attribution's price (same date) must not touch the EUR cash wallet
    or propagate any running-balance delta to other transactions."""
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"AttribUpdateAmount-{id(db_session)}", "BourseDirect PEA", eur_balance=1000.0)

    db_session.add(Product(ticker="STKB.ATTRIB", name="Sample Energy", category="Actif", instrument_type="Action", currency="EUR"))
    await db_session.flush()

    r_create = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "STKB.ATTRIB",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -4.0, "unit_price": 60.0,
        "operation": "Attribution",
    })
    assert r_create.status_code == 201
    tx_id = r_create.json()["id"]

    r_update = await client.put(f"/api/transactions/{tx_id}", json={"unit_price": 65.0})
    assert r_update.status_code == 200
    assert r_update.json()["balance_eur"] is None

    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(1000.0, abs=0.01)


@pytest.mark.asyncio
async def test_update_attribution_date_does_not_recompute_or_propagate_balance(client, db_session):
    """Moving an Attribution to a new date must not give it a running balance or
    shift any other transaction's balance_eur (date_changed branch)."""
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"AttribUpdateDate-{id(db_session)}", "BourseDirect PEA", eur_balance=1000.0)

    db_session.add(Product(ticker="STKD.ATTRIBDATE", name="Sample Luxury", category="Actif", instrument_type="Action", currency="EUR"))
    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # A later real cash transaction with a known balance, so we can prove it's untouched
    later_cash = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2026, 12, 31), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=200.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=200.0, total_amount_eur=200.0,
        balance_eur=1200.0, balance_currency=1200.0,
    )
    db_session.add(later_cash)
    await db_session.flush()

    r_create = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2026-01-01", "type": "Actif", "ticker": "STKD.ATTRIBDATE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -2.0, "unit_price": 500.0,
        "operation": "Attribution",
    })
    assert r_create.status_code == 201
    tx_id = r_create.json()["id"]

    r_update = await client.put(f"/api/transactions/{tx_id}", json={"date": "2026-06-15"})
    assert r_update.status_code == 200
    assert r_update.json()["balance_eur"] is None

    await db_session.refresh(later_cash)
    assert later_cash.balance_eur == pytest.approx(1200.0, abs=0.01)
