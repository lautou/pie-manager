# SPDX-License-Identifier: AGPL-3.0-or-later
"""
balance_eur propagation to the transactions recorded after a created, edited or moved row:
an amount change or a backdated row shifts every later row by its amount (a zero amount
shifts nothing), a date move undoes the row's effect at its old position and applies it at
the new one, and no propagated balance ever ends up as -0.0.
"""
import pytest
from datetime import date
from tests.account_setup import add_account


# ---------------------------------------------------------------------------
# An amount change or a backdated row shifts every later row
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_transaction_propagates_balance_eur_to_subsequent(client, db_session):
    """
    When a transaction's amount changes, balance_eur of all SUBSEQUENT
    transactions for the same account must be updated by the same delta.

    Scenario:
      T1 (2025-01-01): +100€, balance_eur = 100€
      T2 (2025-02-01): +200€, balance_eur = 300€  ← should become 350€ after T1 changed
      T3 (2025-03-01): +50€,  balance_eur = 350€  ← should become 400€

    Change T1 from +100€ to +150€ (delta = +50€):
      T1 balance_eur = 150€
      T2 balance_eur = 350€ (300 + 50)
      T3 balance_eur = 400€ (350 + 50)
    """
    from app.models.product import Product
    from datetime import date as _date
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"RetroBalance-{id(db_session)}", "PEA")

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

    t1 = make_tx(_date(2025, 1, 1), 100.0, 100.0)
    t2 = make_tx(_date(2025, 2, 1), 200.0, 300.0)
    t3 = make_tx(_date(2025, 3, 1),  50.0, 350.0)
    db_session.add_all([t1, t2, t3])
    await db_session.flush()

    # Change T1 from qty=100 to qty=150 (delta = +50)
    r = await client.put(f"/api/transactions/{t1.id}", json={"quantity": 150.0})
    assert r.status_code == 200
    assert r.json()["balance_eur"] == pytest.approx(150.0, abs=0.01)

    # T2 and T3 must be updated retroactively (+50€ delta)
    await db_session.refresh(t2)
    await db_session.refresh(t3)
    assert t2.balance_eur == pytest.approx(350.0, abs=0.01), f"T2: {t2.balance_eur}"
    assert t3.balance_eur == pytest.approx(400.0, abs=0.01), f"T3: {t3.balance_eur}"


@pytest.mark.asyncio
async def test_create_transaction_propagates_balance_eur_to_subsequent(client, db_session):
    """
    Creating a transaction on a past date propagates total_amount_eur to all
    SUBSEQUENT transactions for the same account (same logic as UPDATE).

    Use case: adding a missing fee from the Sheets import.
    The subsequent balance_eur values must shift by the same delta.

    T_existing (2025-01-01): balance_eur = 100€
    ADD fee on 2024-12-01 (-50€) → T_existing.balance_eur must become 50€.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"RetroCreate-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker="FRAIS.TEST", name="Frais test", category="Frais", currency="EUR"))
    await db_session.flush()

    # Pre-existing transaction with a known balance (simulating a Sheets-imported value)
    existing = TxModel(
        portfolio_id=uid, account_id=aid, date=_date(2025, 1, 1), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=100.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=100.0, total_amount_eur=100.0, balance_eur=100.0,
    )
    db_session.add(existing)
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2024-12-01", "type": "Frais", "ticker": "FRAIS.TEST",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -1.0, "unit_price": 50.0,
    })
    assert r.status_code == 201, r.text

    # Reload existing tx — balance_eur must have decreased by 50
    await db_session.refresh(existing)
    assert existing.balance_eur == pytest.approx(50.0, abs=0.01), (
        f"Expected 50.0 (100 - 50 fee delta), got {existing.balance_eur}"
    )


@pytest.mark.asyncio
async def test_create_transaction_zero_amount_skips_retroactive_update(client, db_session):
    """
    When total_amount_eur == 0, the retroactive balance update
    of subsequent transactions is skipped.

    A transaction with quantity=0 or unit_price=0 yields total_amount_eur=0.
    No downstream balance_eur propagation should occur.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"ZeroAmt-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="ETF.ZERO", name="Zero ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    # Existing tx with a known balance (future tx)
    future_tx = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 12, 1), type="Actif",
        ticker="ETF.ZERO", currency="EUR", exchange_rate=1.0,
        quantity=-10.0, unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
        balance_eur=100.0, balance_currency=100.0,
    )
    db_session.add(future_tx)
    await db_session.flush()

    # Create a tx with total_amount_eur = 0 (quantity=0)
    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2025-01-01", "type": "Actif", "ticker": "ETF.ZERO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 0.0, "unit_price": 50.0,  # total_amount_eur = 0
    })
    assert r.status_code == 201

    # future_tx balance_eur must be unchanged (no retroactive update)
    await db_session.refresh(future_tx)
    assert future_tx.balance_eur == pytest.approx(100.0, abs=0.01), (
        f"future_tx balance should be unchanged when total_amount_eur=0, got {future_tx.balance_eur}"
    )



# ---------------------------------------------------------------------------
# A date move re-applies the row at its new position
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_transaction_date_change_recalculates_balance_eur(client, db_session):
    """
    Moving T2 backward (Feb→Dec) undoes its effect from subsequent txs at old position
    and applies it to subsequent txs at the new position.

    Before: T1(Jan, +100, bal=100), T2(Feb, +50, bal=150), T3(Mar, +200, bal=350)
    Move T2 → 2024-12-01 (before T1):
      Undo at old pos: T3 -= 50 → 300
      T2 at Dec: no earlier row → the chain starts there, balance_eur = 50 (issue #209)
      Apply at new pos: T1 += 50 → 150; T3 += 50 → 350
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"DateMove-{id(db_session)}", "PEA")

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

    # Chain: T1(Jan) balance=100, T2(Feb) balance=150 (+50), T3(Mar) balance=350 (+200)
    t1 = make_tx(_date(2025, 1, 1), 100.0, 100.0)
    t2 = make_tx(_date(2025, 2, 1),  50.0, 150.0)
    t3 = make_tx(_date(2025, 3, 1), 200.0, 350.0)
    db_session.add_all([t1, t2, t3])
    await db_session.flush()

    # Move T2 from 2025-02-01 → 2025-01-15 (still between T1 and T3, but T1 is 2025-01-01)
    # New chain after move:
    #   T1 (Jan-01): balance=100, +100 → 100
    #   T2 (Jan-15): balance = 100 + 50 = 150  (prior is T1)
    #   T3 (Mar-01): old was 350 after T2 was at Feb. After undo: 350-50=300. After apply: 300+50=350.
    # Net: T1=100, T2=150, T3=350 (same totals since T2 is still between T1 and T3)
    # Let's move T2 BEFORE T1 to make the test more illustrative.
    # Move T2 → 2024-12-01 (before T1):
    #   Undo at old pos: T3 -= 50 → 300
    #   Recalc T2 at 2024-12-01: no earlier row → balance_eur = 50
    #   Apply at new pos: T1 += 50 → 150; T3 += 50 → 350
    # Final: T2=50, T1=150, T3=350

    r = await client.put(f"/api/transactions/{t2.id}", json={"date": "2024-12-01"})
    assert r.status_code == 200, r.text
    data = r.json()

    # T2 has no earlier transaction at 2024-12-01 → the chain starts there
    assert data["balance_eur"] == pytest.approx(50.0)
    assert data["balance_currency"] == pytest.approx(50.0)

    # T1 (Jan-01) must now include T2's amount: 100 + 50 = 150
    await db_session.refresh(t1)
    assert t1.balance_eur == pytest.approx(150.0, abs=0.01), (
        f"T1 after date move: expected 150, got {t1.balance_eur}"
    )

    # T3 (Mar-01) net change: undo gave 300, apply gave 350 → back to original 350
    await db_session.refresh(t3)
    assert t3.balance_eur == pytest.approx(350.0, abs=0.01), (
        f"T3 after date move: expected 350, got {t3.balance_eur}"
    )


@pytest.mark.asyncio
async def test_update_transaction_date_change_backward_propagates_to_lower_id(client, db_session):
    """
    Regression: moving a manually-added tx (higher id) backward must propagate
    to an imported tx (lower id) that was at the SAME old date.

    Real-world case: FRAIS.TAXE.EUR (id=high) added after LIQUIDITE.EURO (id=low),
    both at Oct-15. Moving FRAIS to Oct-06: LIQUIDITE at Oct-15 must receive the
    fee's impact (it becomes "after" FRAIS chronologically).

    Before:
      T_IMPORT (id=low,  date=Feb, total=-20000, balance=-500)   ← bank-imported
      T_MANUAL (id=high, date=Feb, total=-200,   balance=-700)   ← manually added
      T_FUTURE (id=any,  date=Mar, total=+100,   balance=-600)

    Move T_MANUAL Feb→Jan (before T_IMPORT):
      Undo at Feb: T_MANUAL was after T_IMPORT (higher id) → only T_FUTURE -= (-200) → -600-(-200)=-400
      Recalc T_MANUAL at Jan: no earlier row → the chain starts there, balance=-200
      Apply at Jan: T_IMPORT (Feb>Jan) += -200 → -500+(-200)=-700
                    T_FUTURE (Mar>Jan) += -200 → -400+(-200)=-600  (net 0 vs original)
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"DateMoveLowId-{id(db_session)}", "BNP")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker="FRAIS.TEST.LOW", name="Frais", category="Frais", currency="EUR"))
    await db_session.flush()

    def make_tx(ticker, d, qty, price, bal):
        return TxModel(
            portfolio_id=uid, account_id=aid, date=d, type="Actif",
            ticker=ticker, currency="EUR", exchange_rate=1.0,
            quantity=qty, unit_price=price, unit_price_eur=price,
            total_amount=qty * price, total_amount_eur=qty * price,
            balance_eur=bal, balance_currency=bal,
        )

    # T_IMPORT: bank-imported, lower id, date=Feb, balance from bank statement
    t_import = make_tx("LIQUIDITE.EURO", _date(2025, 2, 1), -20000.0, 1.0, -500.0)
    db_session.add(t_import)
    await db_session.flush()

    # T_MANUAL: added manually AFTER import → higher id, same date=Feb
    # Chain at Feb: t_import (id=low) → t_manual (id=high)
    # t_manual.balance = -500 + (-200) = -700
    t_manual = make_tx("FRAIS.TEST.LOW", _date(2025, 2, 1), -1.0, 200.0, -700.0)
    db_session.add(t_manual)
    await db_session.flush()

    # T_FUTURE: date=Mar, balance=-600 (after +100 on top of t_manual's -700)
    t_future = make_tx("LIQUIDITE.EURO", _date(2025, 3, 1), 100.0, 1.0, -600.0)
    db_session.add(t_future)
    await db_session.flush()

    assert t_import.id < t_manual.id, "t_import must have lower id than t_manual"

    # Move T_MANUAL from Feb-01 → Jan-01 (before T_IMPORT)
    r = await client.put(f"/api/transactions/{t_manual.id}", json={"date": "2025-01-01"})
    assert r.status_code == 200, r.text

    # T_MANUAL at Jan: no earlier tx → the chain starts there (issue #209)
    assert r.json()["balance_eur"] == pytest.approx(-200.0)

    # T_IMPORT (Feb): T_MANUAL is now before it chronologically → gets -200 applied
    # -500 + (-200) = -700
    await db_session.refresh(t_import)
    assert t_import.balance_eur == pytest.approx(-700.0, abs=0.01), (
        f"T_IMPORT at Feb: expected -700 (propagation from moved FRAIS), got {t_import.balance_eur}"
    )

    # T_FUTURE (Mar): undo removed (-200) → -400, apply added (-200) → -600 (net 0)
    await db_session.refresh(t_future)
    assert t_future.balance_eur == pytest.approx(-600.0, abs=0.01), (
        f"T_FUTURE at Mar: expected -600 (net zero change), got {t_future.balance_eur}"
    )


@pytest.mark.asyncio
async def test_update_transaction_date_change_forward_recalculates(client, db_session):
    """
    Moving a transaction FORWARD in time (from Jan to Mar):
    removes it from between T1 and T2, inserting it after T3.

    Before: T1(Jan, +100, bal=100), T2(Feb, +200, bal=300), T3(Mar, +50, bal=350)
    Move T1 → Apr:
      Undo: T2 -= 100 → 200; T3 -= 100 → 250
      Recalc T1 at Apr: prior is T3 at Mar (bal=250) → T1.balance = 250+100=350
      Apply: no tx after Apr → nothing to propagate
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"DateFwd-{id(db_session)}", "PEA")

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

    t1 = make_tx(_date(2025, 1, 1), 100.0, 100.0)
    t2 = make_tx(_date(2025, 2, 1), 200.0, 300.0)
    t3 = make_tx(_date(2025, 3, 1),  50.0, 350.0)
    db_session.add_all([t1, t2, t3])
    await db_session.flush()

    # Move T1 → 2025-04-01 (after T3)
    r = await client.put(f"/api/transactions/{t1.id}", json={"date": "2025-04-01"})
    assert r.status_code == 200, r.text
    data = r.json()

    # T1 moved to Apr: prior is T3 (bal=250 after undo), T1.balance = 250 + 100 = 350
    assert data["balance_eur"] == pytest.approx(350.0, abs=0.01), (
        f"T1 (moved to Apr): expected 350, got {data['balance_eur']}"
    )

    # T2 (Feb): was 300, undo removed T1's +100 → 200
    await db_session.refresh(t2)
    assert t2.balance_eur == pytest.approx(200.0, abs=0.01), (
        f"T2 after T1 moved forward: expected 200, got {t2.balance_eur}"
    )

    # T3 (Mar): was 350, undo removed T1's +100 → 250
    await db_session.refresh(t3)
    assert t3.balance_eur == pytest.approx(250.0, abs=0.01), (
        f"T3 after T1 moved forward: expected 250, got {t3.balance_eur}"
    )



# ---------------------------------------------------------------------------
# A propagated balance is never -0.0
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_balance_eur_no_negative_zero_after_date_move(client, db_session):
    """
    Regression: moving a transaction whose undo+apply on a downstream balance
    cancel exactly (0.0 - delta + delta) must never yield -0.0 in the response.

    Scenario:
      T1 (Jan, +100, bal=100) → T2 (Mar, +50, bal=150)
    Move T2 Feb→Apr then move it back. LIQUIDITE.balance at Mar must be 0.00 not -0.00.

    Simpler: create a transaction whose bulk-update path produces IEEE 754 -0.
    This is guaranteed when the downstream balance is 0.0 and the undo/apply
    delta is the same value.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"NegZeroBulk-{id(db_session)}", "BNP")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # T_SELL (Feb, total=+6290.09) — no balance set; T_LIQ (Feb, highest id, balance=0.0)
    t_sell = TxModel(
        portfolio_id=uid, account_id=aid, date=_date(2026, 3, 5), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=6290.09, unit_price=1.0, unit_price_eur=1.0,
        total_amount=6290.09, total_amount_eur=6290.09,
        balance_eur=None,
    )
    db_session.add(t_sell)
    await db_session.flush()

    t_liq = TxModel(
        portfolio_id=uid, account_id=aid, date=_date(2026, 3, 5), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=-6290.09, unit_price=1.0, unit_price_eur=1.0,
        total_amount=-6290.09, total_amount_eur=-6290.09,
        balance_eur=0.0, balance_currency=0.0,
    )
    db_session.add(t_liq)
    await db_session.flush()

    # Move t_sell to Jan-01: undo subtracts 6290.09 from t_liq (0.0 → -6290.09),
    # apply adds 6290.09 back (-6290.09 + 6290.09 → ±0.0 — must not be -0.0)
    r = await client.put(f"/api/transactions/{t_sell.id}", json={"date": "2026-01-01"})
    assert r.status_code == 200

    # Re-fetch t_liq via list endpoint
    lst = await client.get(f"/api/transactions/?portfolio_id={uid}&account_id={aid}")
    liq = next(t for t in lst.json() if t["id"] == t_liq.id)
    bal = liq["balance_eur"]

    import math
    assert bal == 0.0
    assert math.copysign(1.0, bal) == 1.0, f"balance_eur must not be -0.0, got {bal!r}"


@pytest.mark.asyncio
async def test_balance_eur_never_negative_zero(client, db_session):
    """
    Regression: balance_eur must never be -0.0.
    Occurs when prev_balance + total_amount_eur is a tiny negative float
    that rounds to -0.00 (IEEE 754 negative zero).
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"NegZero-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # A buy that creates a specific prev balance
    t1 = TxModel(
        portfolio_id=uid, account_id=aid, date=_date(2024, 1, 1), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=-45285.632, unit_price=1.0, unit_price_eur=1.0,
        total_amount=-45285.632, total_amount_eur=-45285.632,
        balance_eur=-45285.632, balance_currency=-45285.632,
    )
    db_session.add(t1)
    await db_session.flush()

    # A deposit that nearly exactly cancels the buy: -0.002 rounds to 0.0, not -0.0
    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2024-01-01", "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 45285.63, "unit_price": 1.0,
    })
    assert r.status_code == 201
    bal = r.json()["balance_eur"]
    # Must not be negative zero (math.copysign(1, -0.0) == -1)
    import math
    assert bal == 0.0
    assert math.copysign(1.0, bal) == 1.0, f"balance_eur must not be -0.0, got {bal!r}"


@pytest.mark.parametrize("value, expected", [(-0.0, 0.0), (0.0, 0.0), (-1.5, -1.5)], ids=["neg-zero", "zero", "negative"])
def test_no_neg_zero_turns_negative_zero_into_positive_zero(value, expected):
    """The helper every running balance goes through: -0.0 (what r2 gives for a tiny negative
    sum) becomes +0.0, any other value is unchanged."""
    import math
    from app.services.transaction_balances import no_neg_zero

    result = no_neg_zero(value)
    assert result == expected
    assert math.copysign(1.0, result) == math.copysign(1.0, expected)
