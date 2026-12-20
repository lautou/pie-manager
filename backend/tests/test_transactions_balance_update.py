# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Running balances recomputed by update_transaction, across its paths: date moved or not,
EUR or non-EUR row (balance_currency set from balance_eur, or rebuilt from the row's own
currency chain), and a zero old or new amount (nothing to undo or apply); a date and amount
change together still moves the EUR cash wallet by the new amount.
"""
import pytest
from datetime import date
from tests.account_setup import add_account
from tests.helpers import eur_cash


# ---------------------------------------------------------------------------
# Date moved
# ---------------------------------------------------------------------------

async def test_update_transaction_date_changed_zero_old_amount_skips_undo(client, db_session):
    """
    When old_total_eur == 0, the undo step is skipped.
    Moving a tx with total_amount_eur=0 to a new date: no undo propagation.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"ZeroOldAmt-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="ETF.ZEROOLD", name="Zero Old ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    # tx with total_amount_eur=0
    tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 2, 3), type="Actif",
        ticker="ETF.ZEROOLD", currency="EUR", exchange_rate=1.0,
        quantity=0.0, unit_price=50.0, unit_price_eur=50.0,
        total_amount=0.0, total_amount_eur=0.0,
        balance_eur=100.0, balance_currency=100.0,
    )
    db_session.add(tx)

    # A subsequent tx with known balance (should NOT be changed)
    subsequent = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 3, 3), type="Actif",
        ticker="ETF.ZEROOLD", currency="EUR", exchange_rate=1.0,
        quantity=-5.0, unit_price=50.0, unit_price_eur=50.0,
        total_amount=-250.0, total_amount_eur=-250.0,
        balance_eur=200.0, balance_currency=200.0,
    )
    db_session.add(subsequent)
    await db_session.flush()

    # Move tx to a new date → date_changed=True, old_total_eur=0
    r = await client.put(f"/api/transactions/{tx.id}", json={"date": "2025-01-01"})
    assert r.status_code == 200

    # subsequent balance must remain unchanged (no undo propagation)
    await db_session.refresh(subsequent)
    assert subsequent.balance_eur == pytest.approx(200.0, abs=0.01)


async def test_update_transaction_date_change_with_amount_change_updates_cash_balance(client, db_session):
    """
    Changing BOTH date and amount (quantity/unit_price/exchange_rate) in the same
    edit takes the date_changed branch, which must still apply the amount delta
    to the EUR cash wallet — it used to be silently dropped there (only the non-date-
    move branch called _update_account_cash_balance).
    """
    from app.models.product import Product

    uid, aid, pa = await add_account(db_session, f"DateAndAmount-{id(db_session)}", "PEA", eur_balance=500.0)

    db_session.add(Product(ticker="ETF.DATEAMT", name="Date+Amount ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    r_create = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2025-02-03", "type": "Actif", "ticker": "ETF.DATEAMT",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -5.0, "unit_price": 50.0,
    })
    assert r_create.status_code == 201
    tx_id = r_create.json()["id"]

    # total_amount_eur was -250 (5*50); the EUR cash wallet = 500 - 250 = 250
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(250.0, abs=0.01)

    # Change both the date AND the quantity in the same PUT
    r_update = await client.put(f"/api/transactions/{tx_id}", json={
        "date": "2025-03-10", "quantity": -8.0,
    })
    assert r_update.status_code == 200

    # New total_amount_eur = -8*50 = -400; delta = -400 - (-250) = -150
    # the EUR cash wallet must reflect the delta: 250 + (-150) = 100
    await db_session.refresh(pa)
    assert (await eur_cash(db_session, pa)) == pytest.approx(100.0, abs=0.01)


async def test_update_transaction_date_changed_eur_currency_sets_balance_currency(client, db_session):
    """
    When prev_balance is not None AND currency == 'EUR',
    both balance_eur and balance_currency get set.

    Move a EUR tx to a new position where a prior balance exists.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"DateEurBal-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    def make_tx(d, qty, bal):
        return TxModel(
            portfolio_id=uid, account_id=aid, date=d, type="Actif",
            ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
            quantity=qty, unit_price=1.0, unit_price_eur=1.0,
            total_amount=qty, total_amount_eur=qty,
            balance_eur=bal, balance_currency=bal,
        )

    # T1 (Jan, +100, bal=100)
    t1 = make_tx(date(2025, 1, 1), 100.0, 100.0)
    # T2 (Mar, +200, bal=300) — will be moved to Feb
    t2 = make_tx(date(2025, 3, 1), 200.0, 300.0)
    # T3 (Apr, +50, bal=350)
    t3 = make_tx(date(2025, 4, 1), 50.0, 350.0)
    db_session.add_all([t1, t2, t3])
    await db_session.flush()

    # Move T2 to Feb (between T1 and original Mar position)
    # After move: T2 at Feb, prior = T1 (bal=100), so T2.balance_eur = 100+200=300
    # And currency="EUR" → balance_currency also set to 300
    r = await client.put(f"/api/transactions/{t2.id}", json={"date": "2025-02-01"})
    assert r.status_code == 200
    data = r.json()

    # balance_eur should be 100 (T1 bal) + 200 (T2 amount) = 300
    assert data["balance_eur"] == pytest.approx(300.0, abs=0.01)
    # currency == EUR → balance_currency must also be set
    assert data["balance_currency"] == pytest.approx(300.0, abs=0.01)


async def test_update_transaction_date_changed_zero_new_amount_skips_apply(client, db_session):
    """
    When tx.total_amount_eur == 0 after date change,
    the 'apply at new position' propagation is skipped.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"ZeroNewAmt-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="ETF.ZERONEW", name="Zero New", category="Actif", currency="EUR"))
    await db_session.flush()

    # tx with total_amount_eur=0 (no financial impact)
    tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 3, 3), type="Actif",
        ticker="ETF.ZERONEW", currency="EUR", exchange_rate=1.0,
        quantity=0.0, unit_price=100.0, unit_price_eur=100.0,
        total_amount=0.0, total_amount_eur=0.0,
        balance_eur=50.0, balance_currency=50.0,
    )
    db_session.add(tx)

    # A subsequent tx
    future_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 5, 1), type="Actif",
        ticker="ETF.ZERONEW", currency="EUR", exchange_rate=1.0,
        quantity=-2.0, unit_price=100.0, unit_price_eur=100.0,
        total_amount=-200.0, total_amount_eur=-200.0,
        balance_eur=75.0, balance_currency=75.0,
    )
    db_session.add(future_tx)
    await db_session.flush()

    # Move tx to new date (date_changed=True), total_amount_eur still 0
    r = await client.put(f"/api/transactions/{tx.id}", json={"date": "2025-01-01"})
    assert r.status_code == 200

    # future_tx balance must be unchanged (no apply propagation when total=0)
    await db_session.refresh(future_tx)
    assert future_tx.balance_eur == pytest.approx(75.0, abs=0.01)


async def test_update_transaction_date_changed_non_eur_balance_currency_rebuilt_in_usd(client, db_session):
    """
    Move a USD (non-EUR) tx to a position where a prior EUR balance exists.
    balance_eur is computed; balance_currency is never copied from balance_eur: it is rebuilt
    in USD at the new position (issue #213), here starting the USD chain (issue #209).
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"DateNonEurBal-{id(db_session)}", "IBKR", "USD")

    db_session.add(Product(ticker="PREV.DNEUB", name="Prev EUR", category="Actif", currency="EUR"))
    db_session.add(Product(ticker="AAPL.DNEUB", name="Apple DNEUB", category="Actif", currency="USD"))
    await db_session.flush()

    # Anchor tx: provides a prior balance_eur
    anchor = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 1, 1), type="Actif",
        ticker="PREV.DNEUB", currency="EUR", exchange_rate=1.0,
        quantity=-1.0, unit_price=500.0, unit_price_eur=500.0,
        total_amount=-500.0, total_amount_eur=-500.0,
        balance_eur=500.0, balance_currency=500.0,
    )
    db_session.add(anchor)
    await db_session.flush()

    # USD tx at Feb — will be moved to Feb (just a date change to trigger the date_changed branch)
    # We move it from Mar to Feb to get it after the anchor (Jan) so prior balance is found
    tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 3, 1), type="Actif",
        ticker="AAPL.DNEUB", currency="USD", exchange_rate=0.92,
        quantity=-5.0, unit_price=200.0, unit_price_eur=184.0,
        total_amount=-1000.0, total_amount_eur=-920.0,
        balance_eur=None, balance_currency=None,
    )
    db_session.add(tx)
    await db_session.flush()

    # Move tx from Mar to Feb (between anchor at Jan and old position at Mar)
    # date_changed=True; after move, prior balance = anchor's balance_eur (500.0)
    r = await client.put(f"/api/transactions/{tx.id}", json={"date": "2025-02-01"})
    assert r.status_code == 200
    data = r.json()

    # balance_eur should be computed: anchor_balance (500) + total_amount_eur (-920) = -420
    assert data["balance_eur"] == pytest.approx(500.0 + (-920.0), abs=0.01)
    # currency != EUR → balance_currency is the USD chain's: no earlier USD row, so -1000 USD
    assert data["balance_currency"] == pytest.approx(-1000.0)



# ---------------------------------------------------------------------------
# Same date
# ---------------------------------------------------------------------------

async def test_update_transaction_no_date_change_eur_auto_calc_sets_balance_currency(client, db_session):
    """
    In the else branch (no date change), when balance_eur is None
    and prev_balance is found AND currency == 'EUR', balance_currency is also set.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"ElseEurBal-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # Prev tx with known balance
    prev_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 1, 1), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=200.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=200.0, total_amount_eur=200.0,
        balance_eur=200.0, balance_currency=200.0,
    )
    db_session.add(prev_tx)
    await db_session.flush()

    # Current tx with balance_eur=None, currency=EUR → on edit, auto-calc fills both
    curr_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 2, 1), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=50.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=50.0, total_amount_eur=50.0,
        balance_eur=None, balance_currency=None,  # simulating pre-fix transaction
    )
    db_session.add(curr_tx)
    await db_session.flush()

    # Edit without changing date (no date_changed → else branch) → triggers auto-calc
    r = await client.put(f"/api/transactions/{curr_tx.id}", json={})
    assert r.status_code == 200
    data = r.json()

    # balance_eur = prev (200) + amount (50) = 250
    assert data["balance_eur"] == pytest.approx(250.0, abs=0.01)
    # currency == EUR → balance_currency also set
    assert data["balance_currency"] == pytest.approx(250.0, abs=0.01)


async def test_update_transaction_no_date_change_delta_eur_sets_balance_currency(client, db_session):
    """
    In the else branch (no date change), when delta != 0
    AND balance_eur is not None AND currency == 'EUR', balance_currency is set.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"DeltaEurBal-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # tx with known balance_eur and currency=EUR
    tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 3, 3), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=100.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=100.0, total_amount_eur=100.0,
        balance_eur=100.0, balance_currency=100.0,
    )
    db_session.add(tx)
    await db_session.flush()

    # Change quantity (no date change) → delta != 0, currency=EUR
    r = await client.put(f"/api/transactions/{tx.id}", json={"quantity": 150.0})
    assert r.status_code == 200
    data = r.json()

    # total_amount_eur was 100, now 150 → delta = 50
    # balance_eur was 100, now 100 + 50 = 150
    assert data["balance_eur"] == pytest.approx(150.0, abs=0.01)
    # currency == EUR → balance_currency also updated
    assert data["balance_currency"] == pytest.approx(150.0, abs=0.01)


async def test_update_transaction_no_date_change_non_eur_balance_currency_from_usd_chain(client, db_session):
    """
    An edit without a date change fills a missing balance_eur from the EUR balance before it;
    the USD row's balance_currency comes from its USD chain, never from balance_eur.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"ElseNonEurBal-{id(db_session)}", "IBKR", "USD")

    db_session.add(Product(ticker="PREV.NEUB2", name="Prev EUR", category="Actif", currency="EUR"))
    db_session.add(Product(ticker="AAPL.NEUB2", name="Apple NEUB2", category="Actif", currency="USD"))
    await db_session.flush()

    # Prev tx with known balance
    prev_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 1, 1), type="Actif",
        ticker="PREV.NEUB2", currency="EUR", exchange_rate=1.0,
        quantity=-1.0, unit_price=300.0, unit_price_eur=300.0,
        total_amount=-300.0, total_amount_eur=-300.0,
        balance_eur=300.0, balance_currency=300.0,
    )
    db_session.add(prev_tx)
    await db_session.flush()

    # Current USD tx with balance_eur=None → on edit (no date change), auto-calc fills balance_eur
    # and starts the USD chain in USD (no earlier USD row, issue #209), never copying balance_eur
    curr_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 2, 1), type="Actif",
        ticker="AAPL.NEUB2", currency="USD", exchange_rate=0.92,
        quantity=-10.0, unit_price=100.0, unit_price_eur=92.0,
        total_amount=-1000.0, total_amount_eur=-920.0,
        balance_eur=None, balance_currency=None,
    )
    db_session.add(curr_tx)
    await db_session.flush()

    # Edit without changing date → else branch, balance_eur=None, currency=USD → 313->316 false
    r = await client.put(f"/api/transactions/{curr_tx.id}", json={})
    assert r.status_code == 200
    data = r.json()

    # balance_eur = prev (300) + total_amount_eur (-920) = -620
    assert data["balance_eur"] == pytest.approx(300.0 + (-920.0), abs=0.01)
    # currency != EUR → balance_currency is not balance_eur but -1000 USD
    assert data["balance_currency"] == pytest.approx(-1000.0)


async def test_update_transaction_no_date_change_delta_non_eur_balance_currency_from_usd_chain(client, db_session):
    """
    An amount edit without a date change shifts balance_eur by the delta; the USD row's
    balance_currency is rebuilt in USD (issue #213), never copied from balance_eur.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"DeltaNonEurBal-{id(db_session)}", "IBKR", "USD")

    db_session.add(Product(ticker="AAPL.DNEUB2", name="Apple DNEUB2", category="Actif", currency="USD"))
    await db_session.flush()

    # USD tx with known balance_eur (in EUR) — currency is USD, not EUR
    tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 3, 3), type="Actif",
        ticker="AAPL.DNEUB2", currency="USD", exchange_rate=0.92,
        quantity=-100.0, unit_price=10.0, unit_price_eur=9.2,
        total_amount=-1000.0, total_amount_eur=-920.0,
        balance_eur=-920.0, balance_currency=None,  # balance_currency is null (USD qty)
    )
    db_session.add(tx)
    await db_session.flush()

    # Change quantity (no date change) → delta != 0, currency=USD
    r = await client.put(f"/api/transactions/{tx.id}", json={"quantity": -150.0})
    assert r.status_code == 200
    data = r.json()

    # total_amount_eur was -920, now -150 * 10 * 0.92 = -1380 → delta = -460
    # balance_eur was -920, now -920 + (-460) = -1380
    assert data["balance_eur"] == pytest.approx(-920.0 + (-460.0), abs=0.01)
    # currency != EUR → balance_currency is never copied from balance_eur; the null USD chain
    # starts at this first USD row (issue #209), from the edited amount: -150 x 10 USD
    assert data["balance_currency"] == pytest.approx(-1500.0)


async def test_update_transaction_date_moved_forward_keeps_its_own_balance(client, db_session):
    """Moving a row to a later date with no amount change and no row in between: the undo of
    its old position must not reach the row itself (it now sits after that position), or its
    stored balance drops by its own amount while the recomputed value, equal to the loaded
    one, is never written back."""
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"DateForward-{id(db_session)}", "PEA")
    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    def make_tx(d, qty, bal):
        return TxModel(
            portfolio_id=uid, account_id=aid, date=d, type="Actif",
            ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
            quantity=qty, unit_price=1.0, unit_price_eur=1.0,
            total_amount=qty, total_amount_eur=qty,
            balance_eur=bal, balance_currency=bal,
        )

    first = make_tx(date(2025, 1, 2), 400.0, 400.0)
    moved = make_tx(date(2025, 1, 6), -70.0, 330.0)
    last = make_tx(date(2025, 3, 3), 20.0, 350.0)
    db_session.add_all([first, moved, last])
    await db_session.flush()

    # Autoflush used to hide the bug: a lookup flushed the row's interim NULL balance, so the
    # recomputed one was written back. Without it the stale value stays in the database.
    db_session.sync_session.autoflush = False
    r = await client.put(f"/api/transactions/{moved.id}", json={"date": "2025-02-10"})
    assert r.status_code == 200

    for row in (first, moved, last):
        await db_session.refresh(row)
    assert (first.balance_eur, moved.balance_eur, last.balance_eur) == (400.0, 330.0, 350.0)
    assert moved.balance_currency == 330.0
