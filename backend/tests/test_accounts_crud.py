# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for /api/brokers: list, create, update, delete and portfolio assignment.
"""

import pytest
from datetime import date

from app.models.product import Product
from app.models.transaction import Transaction

from tests.factories import add_broker_account, add_portfolio
from tests.helpers import create_portfolio, create_broker


# ---------------------------------------------------------------------------
# GET /api/brokers/: list
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_list_accounts_empty(client, db_session):
    uid = await create_portfolio(client, f"AccList-Empty-{id(db_session)}")
    r = await client.get("/api/brokers/", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert r.json() == []


@pytest.mark.asyncio
async def test_list_accounts_returns_created(client, db_session):
    uid = await create_portfolio(client, f"AccList-{id(db_session)}")
    await create_broker(client, uid, "Degiro")
    await create_broker(client, uid, "BourseDir")
    r = await client.get("/api/brokers/", params={"portfolio_id": uid})
    assert r.status_code == 200
    names = [a["name"] for a in r.json()]
    assert "Degiro" in names
    assert "BourseDir" in names


@pytest.mark.asyncio
async def test_list_accounts_isolates_by_user(client, db_session):
    uid_a = await create_portfolio(client, f"AccIso-A-{id(db_session)}")
    uid_b = await create_portfolio(client, f"AccIso-B-{id(db_session)}")
    await create_broker(client, uid_a, "OnlyA")
    r = await client.get("/api/brokers/", params={"portfolio_id": uid_b})
    assert r.json() == []


@pytest.mark.asyncio
async def test_list_accounts_returns_all_fields(client, db_session):
    """
    Lines 64-65: list_accounts returns id, portfolio_id, name, currency fields.
    """
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccFields-{suffix}")
    acc = await create_broker(client, uid, "Degiro", "EUR")

    r = await client.get("/api/brokers/", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 1
    a = data[0]
    assert a["id"] == acc["id"]
    assert a["name"] == "Degiro"
    assert a["currency"] == "EUR"


@pytest.mark.asyncio
async def test_list_accounts_includes_commission_schedule(client, db_session):
    """GET /api/accounts/ includes commission_schedule field."""
    pid = await create_portfolio(client, "CommissionListTest")
    await create_broker(client, pid, name="Degiro List")

    r = await client.get("/api/brokers/", params={"portfolio_id": pid})
    assert r.status_code == 200
    accounts = r.json()
    assert len(accounts) == 1
    assert "commission_schedule" in accounts[0]


@pytest.mark.asyncio
async def test_list_accounts_includes_allowed_tickers(client, db_session):
    """GET /api/accounts/ includes allowed_tickers field."""
    pid = await create_portfolio(client, "AllowedTickersListTest")
    await create_broker(client, pid, name="PEA List")

    r = await client.get("/api/brokers/", params={"portfolio_id": pid})
    assert r.status_code == 200
    accounts = r.json()
    assert len(accounts) == 1
    assert "allowed_tickers" in accounts[0]


@pytest.mark.asyncio
async def test_list_all_accounts_no_portfolio_filter(client, db_session):
    """GET /api/accounts/ without portfolio_id returns all accounts."""
    pid1 = await create_portfolio(client, "AllAccP1")
    pid2 = await create_portfolio(client, "AllAccP2")
    await create_broker(client, pid1, name="AccP1")
    await create_broker(client, pid2, name="AccP2")

    # Without filter: returns accounts from both portfolios
    r = await client.get("/api/brokers/")
    assert r.status_code == 200
    names = [a["name"] for a in r.json()]
    assert "AccP1" in names
    assert "AccP2" in names


# ---------------------------------------------------------------------------
# POST /api/brokers/: create
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_broker(client, db_session):
    uid = await create_portfolio(client, f"AccCreate-{id(db_session)}")
    r = await client.post("/api/brokers/", json={
        "name": "IB", "currency": "USD", "portfolio_ids": [uid],
    })
    assert r.status_code == 201
    data = r.json()
    assert data["name"] == "IB"
    assert data["currency"] == "USD"
    assert "id" in data
    assert data["is_cto"] is False


@pytest.mark.asyncio
async def test_create_broker_with_is_cto(client, db_session):
    uid = await create_portfolio(client, f"AccCreateCto-{id(db_session)}")
    r = await client.post("/api/brokers/", json={
        "name": "CTO broker", "is_cto": True, "portfolio_ids": [uid],
    })
    assert r.status_code == 201
    assert r.json()["is_cto"] is True


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}: update
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_broker_toggles_is_cto_and_omitting_it_keeps_it(client, db_session):
    uid = await create_portfolio(client, f"AccUpdCto-{id(db_session)}")
    broker_id = (await client.post("/api/brokers/", json={
        "name": "Toggle", "portfolio_ids": [uid],
    })).json()["id"]

    r = await client.put(f"/api/brokers/{broker_id}", json={"is_cto": True})
    assert r.status_code == 200
    assert r.json()["is_cto"] is True

    # A name/color-only update must not reset the flag.
    r = await client.put(f"/api/brokers/{broker_id}", json={"name": "Renamed"})
    assert r.status_code == 200
    assert r.json()["is_cto"] is True

    listed = (await client.get("/api/brokers/", params={"portfolio_id": uid})).json()
    assert [b["is_cto"] for b in listed] == [True]


@pytest.mark.asyncio
async def test_update_broker_rejects_null_is_cto(client, db_session):
    uid = await create_portfolio(client, f"AccUpdCtoNull-{id(db_session)}")
    broker_id = (await client.post("/api/brokers/", json={
        "name": "NullCto", "portfolio_ids": [uid],
    })).json()["id"]
    r = await client.put(f"/api/brokers/{broker_id}", json={"is_cto": None})
    assert r.status_code == 422


@pytest.mark.asyncio
async def test_update_account_name_and_color(client, db_session):
    """PUT /api/accounts/{id} updates name and color."""
    pid = await create_portfolio(client, "UpdateAccTest")
    acc = await create_broker(client, pid, name="OldName")
    acc_id = acc["id"]

    r = await client.put(f"/api/brokers/{acc_id}", json={"name": "NewName", "color": "#FF4D4F"})
    assert r.status_code == 200
    data = r.json()
    assert data["name"] == "NewName"
    assert data["color"] == "#FF4D4F"


@pytest.mark.asyncio
async def test_update_account_not_found(client):
    """PUT account on non-existent id returns 404."""
    r = await client.put("/api/brokers/999999", json={"name": "X"})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# DELETE /api/brokers/{id}
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_delete_account_no_transactions(client, db_session):
    """DELETE account with no transactions succeeds."""
    pid = await create_portfolio(client, "DeleteAccTest")
    acc = await create_broker(client, pid, name="ToDelete")
    acc_id = acc["id"]

    r = await client.delete(f"/api/brokers/{acc_id}")
    assert r.status_code == 204

    # Account should be gone
    r2 = await client.get("/api/brokers/", params={"portfolio_id": pid})
    assert all(a["id"] != acc_id for a in r2.json())


@pytest.mark.asyncio
async def test_delete_account_not_found(client):
    """DELETE non-existent account returns 404."""
    r = await client.delete("/api/brokers/999999")
    assert r.status_code == 404


@pytest.mark.asyncio
async def test_delete_account_with_transactions_returns_400(client, db_session):
    """DELETE account with linked transactions returns 400."""
    portfolio = await add_portfolio(db_session, f"DelAccTx-{id(db_session)}")
    uid = portfolio.id

    account = await add_broker_account(db_session, uid, "Locked", "EUR")
    aid = account.id

    db_session.add(Product(ticker="LOCK.TEST", name="Lock Test", category="Actif", currency="EUR"))
    await db_session.flush()

    tx = Transaction(
        portfolio_id=uid, account_id=aid, date=date(2026, 1, 1),
        type="Actif", ticker="LOCK.TEST", currency="EUR", exchange_rate=1.0,
        quantity=-1.0, unit_price=10.0, unit_price_eur=10.0,
        total_amount=-10.0, total_amount_eur=-10.0,
    )
    db_session.add(tx)
    await db_session.flush()

    r = await client.delete(f"/api/brokers/{aid}")
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "broker.has_transactions"


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}/portfolios
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_account_portfolios(client, db_session):
    """PUT /api/accounts/{id}/portfolios replaces portfolio assignments."""
    pid1 = await create_portfolio(client, f"UpdPorts-P1-{id(db_session)}")
    pid2 = await create_portfolio(client, f"UpdPorts-P2-{id(db_session)}")

    # Create account assigned to pid1 only
    r = await client.post("/api/brokers/", json={"name": "Transferable", "currency": "EUR", "portfolio_ids": [pid1]})
    assert r.status_code == 201
    acc_id = r.json()["id"]
    assert r.json()["portfolio_ids"] == [pid1]

    # Assign to both portfolios
    r = await client.put(f"/api/brokers/{acc_id}/portfolios", json={"portfolio_ids": [pid1, pid2]})
    assert r.status_code == 200
    assert set(r.json()["portfolio_ids"]) == {pid1, pid2}

    # Remove from pid1, keep only pid2
    r = await client.put(f"/api/brokers/{acc_id}/portfolios", json={"portfolio_ids": [pid2]})
    assert r.status_code == 200
    assert r.json()["portfolio_ids"] == [pid2]

    # Account no longer appears in pid1 list
    r = await client.get("/api/brokers/", params={"portfolio_id": pid1})
    assert all(a["id"] != acc_id for a in r.json())

    # Account still appears in pid2 list
    r = await client.get("/api/brokers/", params={"portfolio_id": pid2})
    assert any(a["id"] == acc_id for a in r.json())


@pytest.mark.asyncio
async def test_update_account_portfolios_404(client, db_session):
    """PUT /api/accounts/{id}/portfolios returns 404 for unknown account."""
    r = await client.put("/api/brokers/999999/portfolios", json={"portfolio_ids": []})
    assert r.status_code == 404
