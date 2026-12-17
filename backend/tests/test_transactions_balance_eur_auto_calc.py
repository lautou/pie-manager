# SPDX-License-Identifier: AGPL-3.0-or-later
"""
balance_eur auto-calculation on create and on a re-save: built from the most recent PRIOR
balance of the same (portfolio, account), never a later one nor another portfolio's on a
shared broker, starting from zero on a new account's first row; a re-save fills a missing
balance_eur, or a missing balance_currency on a non-EUR row.
"""
import pytest
from datetime import date, timedelta
from sqlalchemy import select
from app.models.portfolio_account import PortfolioAccount
from tests.account_setup import add_account

_TODAY = date.today().isoformat()
_LAST_WEEK = (date.today() - timedelta(days=7)).isoformat()


# ---------------------------------------------------------------------------
# balance_eur computed on create
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_transaction_auto_calculates_balance_eur(client, db_session):
    """
    When balance_eur is not provided, the backend auto-calculates it from the
    most recent known balance for the same account + total_amount_eur.

    Scenario: BourseDirect PEA last known balance = 418.36€ (from STKC.PA dividend).
    Adding +40€ LIQUIDITE.EURO → balance_eur = 418.36 + 40 = 458.36€.
    This populates the 'Contrevaleur solde EUR' column in the transactions list.
    """
    from app.models.product import Product

    uid, aid, _ = await add_account(db_session, f"BalEur-{id(db_session)}", "PEA", eur_balance=418.36)

    # Previous transaction with a known balance (e.g. imported from Sheets)
    db_session.add(Product(ticker="STKC.PA.BAL", name="Sample Electric", category="Actif", currency="EUR"))
    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # First transaction: a Revenu with known balance_eur
    r1 = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _LAST_WEEK, "type": "Revenu", "ticker": "STKC.PA.BAL",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 24.0, "unit_price": 3.9,
        "balance_currency": 418.36, "balance_eur": 418.36,
    })
    assert r1.status_code == 201

    # New transaction: balance_eur not provided → must be auto-calculated
    r2 = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 40.0, "unit_price": 1.0,
    })
    assert r2.status_code == 201
    data = r2.json()

    # total_amount_eur = 40 × 1 × 1 = 40€ → balance_eur = 418.36 + 40 = 458.36
    assert data["balance_eur"] == pytest.approx(418.36 + 40.0, abs=0.01), (
        f"Expected balance_eur=458.36, got {data['balance_eur']}. "
        "Auto-calculation of Contrevaleur solde EUR failed."
    )
    assert data["balance_currency"] == pytest.approx(458.36, abs=0.01)


@pytest.mark.asyncio
async def test_create_transaction_balance_eur_scoped_per_portfolio_shared_broker(client, db_session):
    """
    Regression test: a broker (account_id) shared by two portfolios must NOT
    leak balance_eur between them when computing the running balance.

    Scenario (real bug): Degiro used by both Portfolio 1 and Portfolio 2.
    Portfolio 1's most recent transaction has balance_eur=41.27€.
    Portfolio 2's own last known balance is 1.38€. Depositing 1850€ into
    Portfolio 2's Degiro account must yield 1.38 + 1850 = 1851.38€ — NOT
    41.27 + 1850 = 1891.27€ (Portfolio 1's balance leaking into Portfolio 2).
    """
    from app.models.portfolio import Portfolio
    from app.models.broker import Broker
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    portfolio_a = Portfolio(name=f"SharedBrokerA-{id(db_session)}")
    portfolio_b = Portfolio(name=f"SharedBrokerB-{id(db_session)}")
    db_session.add_all([portfolio_a, portfolio_b])
    await db_session.flush()
    pid_a, pid_b = portfolio_a.id, portfolio_b.id

    # Single broker shared by both portfolios (matches the Broker/Compte model)
    broker = Broker(name="SharedDegiro", currency="EUR")
    db_session.add(broker)
    await db_session.flush()
    aid = broker.id
    db_session.add(PortfolioAccount(portfolio_id=pid_a, broker_id=aid))
    db_session.add(PortfolioAccount(portfolio_id=pid_b, broker_id=aid))
    await db_session.flush()

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker="FRAIS.COURTAGE.EUR", name="Frais courtage", category="Frais", currency="EUR"))
    await db_session.flush()

    # Portfolio A (Portfolio-1-like): larger, more recent balance on the shared broker
    db_session.add(TxModel(
        portfolio_id=pid_a, account_id=aid, date=date(2026, 6, 10), type="Frais",
        ticker="FRAIS.COURTAGE.EUR", currency="EUR", exchange_rate=1.0,
        quantity=-1, unit_price=3.0, unit_price_eur=3.0,
        total_amount=-3.0, total_amount_eur=-3.0,
        balance_eur=41.27, balance_currency=41.27,
    ))
    # Portfolio B (Portfolio-2-like): smaller, older balance on the SAME broker
    db_session.add(TxModel(
        portfolio_id=pid_b, account_id=aid, date=date(2026, 3, 23), type="Frais",
        ticker="FRAIS.COURTAGE.EUR", currency="EUR", exchange_rate=1.0,
        quantity=-1, unit_price=3.0, unit_price_eur=3.0,
        total_amount=-3.0, total_amount_eur=-3.0,
        balance_eur=1.38, balance_currency=1.38,
    ))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid_b, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 1850.0, "unit_price": 1.0,
    })
    assert r.status_code == 201
    data = r.json()

    # Must use portfolio B's own 1.38€ baseline, not portfolio A's 41.27€
    assert data["balance_eur"] == pytest.approx(1851.38, abs=0.01), (
        f"Expected balance_eur=1851.38 (1.38 + 1850, scoped to portfolio B), "
        f"got {data['balance_eur']} — balance_eur is leaking across portfolios "
        f"sharing the same broker."
    )


@pytest.mark.asyncio
async def test_create_transaction_first_row_of_a_new_account_starts_balance_eur(client, db_session):
    """
    The first transaction of a new account starts the running balance from zero (issue #209).
    """
    from app.models.product import Product

    uid, aid, _ = await add_account(db_session, f"NoPrevBal-{id(db_session)}", "New Account")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 100.0, "unit_price": 1.0,
    })
    assert r.status_code == 201
    assert r.json()["balance_eur"] == pytest.approx(100.0)
    assert r.json()["balance_currency"] == pytest.approx(100.0)


@pytest.mark.asyncio
async def test_create_transaction_uses_prior_balance_not_future(client, db_session):
    """
    Regression: when a transaction is inserted at a PAST date, balance_eur must be
    calculated from the most recent PRIOR balance (date < new_tx.date), NOT from
    a more-recent balance that happens to exist in the DB.

    Scenario:
      T1 (2025-01-01): balance_eur = 0€  ← prior balance
      T2 (2025-03-01): balance_eur = 100€ ← FUTURE, must NOT be used
      INSERT new tx on 2025-02-01 with amount -50€
      → new balance must be 0 + (-50) = -50€, NOT 100 + (-50) = 50€
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel
    from datetime import date as _date

    uid, aid, _ = await add_account(db_session, f"PriorBal-{id(db_session)}", "PEA")

    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker="FRAIS.TEST.B", name="Frais test B", category="Frais", currency="EUR"))
    await db_session.flush()

    # T1 — prior balance = 0
    t1 = TxModel(
        portfolio_id=uid, account_id=aid, date=_date(2025, 1, 1), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=100.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=100.0, total_amount_eur=100.0, balance_eur=0.0,
    )
    # T2 — future balance (must NOT be used as prior reference)
    t2 = TxModel(
        portfolio_id=uid, account_id=aid, date=_date(2025, 3, 1), type="Actif",
        ticker="LIQUIDITE.EURO", currency="EUR", exchange_rate=1.0,
        quantity=50.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=50.0, total_amount_eur=50.0, balance_eur=100.0,
    )
    db_session.add_all([t1, t2])
    await db_session.flush()

    r = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2025-02-01", "type": "Frais", "ticker": "FRAIS.TEST.B",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -1.0, "unit_price": 50.0,
    })
    assert r.status_code == 201, r.text
    data = r.json()

    # balance_eur must use T1's balance (0) + (-50) = -50, NOT T2's balance (100) + (-50) = 50
    assert data["balance_eur"] == pytest.approx(-50.0, abs=0.01), (
        f"Bug: used future balance instead of prior balance. Got {data['balance_eur']}"
    )

    # T2's balance must be updated by the delta: 100 + (-50) = 50
    await db_session.refresh(t2)
    assert t2.balance_eur == pytest.approx(50.0, abs=0.01)



# ---------------------------------------------------------------------------
# A re-save fills a missing running balance
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_transaction_auto_calculates_balance_eur_when_null(client, db_session):
    """
    Editing and re-saving a transaction with balance_eur=null triggers auto-calculation.
    This fixes existing transactions created before the auto-calc feature was added.
    User workflow: click pencil → save without changes → balance_eur appears.
    """
    from app.models.product import Product

    uid, aid, _ = await add_account(db_session, f"UpdBalEur-{id(db_session)}", "PEA", eur_balance=418.36)

    db_session.add(Product(ticker="STKC.PA.UPD", name="Sample Electric", category="Actif", currency="EUR"))
    db_session.add(Product(ticker="LIQUIDITE.EURO", name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    # Previous transaction with known balance_eur (imported from Sheets)
    await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _LAST_WEEK, "type": "Revenu", "ticker": "STKC.PA.UPD",
        "currency": "EUR", "exchange_rate": 1.0, "quantity": 24.0, "unit_price": 3.9,
        "balance_eur": 418.36, "balance_currency": 418.36,
    })

    # Transaction created with balance_eur=null (before the auto-calc fix)
    r_old = await client.post("/api/transactions/", json={
        "portfolio_id": uid, "account_id": aid,
        "date": _TODAY, "type": "Actif", "ticker": "LIQUIDITE.EURO",
        "currency": "EUR", "exchange_rate": 1.0, "quantity": 40.0, "unit_price": 1.0,
    })
    assert r_old.status_code == 201
    tx_id = r_old.json()["id"]

    # Force balance_eur back to null to simulate a pre-fix transaction
    from app.models.transaction import Transaction as TxModel
    tx_obj_result = await db_session.execute(
        select(TxModel).where(TxModel.id == tx_id)
    )
    tx_obj = tx_obj_result.scalar_one()
    tx_obj.balance_eur = None
    tx_obj.balance_currency = None
    await db_session.flush()

    # User clicks pencil + save without changes → PUT triggers auto-calc
    r_update = await client.put(f"/api/transactions/{tx_id}", json={})
    assert r_update.status_code == 200
    data = r_update.json()

    # balance_eur should now be calculated: 418.36 + 40 = 458.36
    assert data["balance_eur"] == pytest.approx(458.36, abs=0.01), (
        f"Expected balance_eur=458.36 after edit-save, got {data['balance_eur']}"
    )


@pytest.mark.asyncio
async def test_update_non_eur_transaction_auto_calculates_balance_currency(client, db_session):
    """
    Editing and re-saving a non-EUR transaction with balance_currency=null triggers
    auto-calculation from the previous same-currency balance.

    User workflow: click pencil on JPYEUR=X transaction → save without changes
    → balance_currency (Solde compte devise) appears.
    """
    from app.models.product import Product
    from app.models.transaction import Transaction as TxModel

    uid, aid, _ = await add_account(db_session, f"JpyUpdBal-{id(db_session)}", "Revolut6")

    db_session.add(Product(ticker="JPYEUR=X", name="JPY/EUR", category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()

    # Anchor: first JPY purchase with known balance_currency
    anchor = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2025, 5, 21), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.006215,
        quantity=98400.0, unit_price=1.0, unit_price_eur=0.006215,
        total_amount=98400.0, total_amount_eur=611.56,
        balance_currency=4823150.0, balance_eur=29760.18,
    )
    db_session.add(anchor)
    await db_session.flush()

    # Later withdrawal — balance_currency was null (created before the fix)
    withdrawal = TxModel(
        portfolio_id=uid, account_id=aid, date=date(2026, 5, 25), type="Actif",
        ticker="JPYEUR=X", currency="JPY", exchange_rate=0.005463,
        quantity=-8760.0, unit_price=1.0, unit_price_eur=0.005463,
        total_amount=-8760.0, total_amount_eur=-47.86,
        balance_currency=None, balance_eur=29712.32,
    )
    db_session.add(withdrawal)
    await db_session.flush()
    tx_id = withdrawal.id

    # User clicks pencil → save without changes → PUT with same values
    r = await client.put(f"/api/transactions/{tx_id}", json={
        "portfolio_id": uid, "account_id": aid,
        "date": "2026-05-25", "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "JPY", "exchange_rate": 0.005463,
        "quantity": -8760.0, "unit_price": 1.0,
    })
    assert r.status_code == 200

    # balance_currency = 4823150 + (-8760) = 4814390 JPY
    assert r.json()["balance_currency"] == pytest.approx(4814390.0, abs=0.01)
