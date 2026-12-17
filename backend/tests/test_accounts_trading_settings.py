# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for the broker trading settings endpoints: commission schedule,
allowed tickers, sale rate, fees in CUMP and FX commission.
"""

import pytest


from tests.helpers import create_portfolio, create_broker


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}/commission
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_commission_schedule(client, db_session):
    """PUT /api/accounts/{id}/commission updates commission_schedule."""
    pid = await create_portfolio(client, "CommissionTest")
    acc = await create_broker(client, pid, name="Degiro Commission")
    acc_id = acc["id"]

    schedule = [{"up_to": None, "type": "flat", "value": 3.0}]
    r = await client.put(f"/api/brokers/{acc_id}/commission",
                         json={"commission_schedule": schedule})
    assert r.status_code == 200
    data = r.json()
    assert data["commission_schedule"] == schedule


@pytest.mark.asyncio
async def test_update_commission_schedule_not_found(client):
    """PUT commission on non-existent account returns 404."""
    r = await client.put("/api/brokers/999999/commission",
                         json={"commission_schedule": []})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}/allowed-tickers
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_allowed_tickers(client, db_session):
    """PUT /api/accounts/{id}/allowed-tickers sets the whitelist."""
    pid = await create_portfolio(client, "AllowedTickersTest")
    acc = await create_broker(client, pid, name="PEA Tickers")
    acc_id = acc["id"]

    tickers = ["STKA.PA", "STKB.PA", "LIQUIDITE.EURO"]
    r = await client.put(f"/api/brokers/{acc_id}/allowed-tickers",
                         json={"allowed_tickers": tickers})
    assert r.status_code == 200
    assert r.json()["allowed_tickers"] == tickers


@pytest.mark.asyncio
async def test_update_allowed_tickers_null_removes_restriction(client, db_session):
    """PUT with null removes the whitelist restriction."""
    pid = await create_portfolio(client, "AllowedTickersNullTest")
    acc = await create_broker(client, pid, name="All Products")
    acc_id = acc["id"]

    r = await client.put(f"/api/brokers/{acc_id}/allowed-tickers",
                         json={"allowed_tickers": None})
    assert r.status_code == 200
    assert r.json()["allowed_tickers"] is None


@pytest.mark.asyncio
async def test_update_allowed_tickers_not_found(client):
    """PUT on non-existent account returns 404."""
    r = await client.put("/api/brokers/999999/allowed-tickers",
                         json={"allowed_tickers": ["STKA.PA"]})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}/sale-rate
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_commission_sale_rate(client, db_session):
    """PUT /api/accounts/{id}/sale-rate updates commission_sale_rate."""
    pid = await create_portfolio(client, "SaleRateTest")
    acc = await create_broker(client, pid, name="auCoffre SaleRate")
    acc_id = acc["id"]

    r = await client.put(f"/api/brokers/{acc_id}/sale-rate",
                         json={"commission_sale_rate": 0.03})
    assert r.status_code == 200
    assert r.json()["commission_sale_rate"] == pytest.approx(0.03)


@pytest.mark.asyncio
async def test_update_commission_sale_rate_not_found(client):
    """PUT sale-rate on non-existent account returns 404."""
    r = await client.put("/api/brokers/999999/sale-rate",
                         json={"commission_sale_rate": 0.03})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}/include-fees
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_include_fees_in_cump(client, db_session):
    """PUT /api/accounts/{id}/include-fees updates include_fees_in_cump."""
    pid = await create_portfolio(client, "IncludeFeesTest")
    acc = await create_broker(client, pid, name="Degiro Fees")
    acc_id = acc["id"]

    r = await client.put(f"/api/brokers/{acc_id}/include-fees",
                         json={"include_fees_in_cump": False})
    assert r.status_code == 200
    assert r.json()["include_fees_in_cump"] is False

    r2 = await client.put(f"/api/brokers/{acc_id}/include-fees",
                          json={"include_fees_in_cump": True})
    assert r2.status_code == 200
    assert r2.json()["include_fees_in_cump"] is True


@pytest.mark.asyncio
async def test_update_include_fees_not_found(client):
    """PUT include-fees on non-existent account returns 404."""
    r = await client.put("/api/brokers/999999/include-fees",
                         json={"include_fees_in_cump": False})
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# PUT /api/brokers/{id}/fx-commission
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_update_fx_commission(client, db_session):
    """PUT /api/accounts/{id}/fx-commission sets monthly FX params."""
    pid = await create_portfolio(client, "FXCommTest")
    acc = await create_broker(client, pid, name="Revolut FX")
    acc_id = acc["id"]

    r = await client.put(f"/api/brokers/{acc_id}/fx-commission", json={
        "monthly_free_eur": 1000.0,
        "above_monthly_rate": 0.01,
        "weekend_rate": 0.01,
    })
    assert r.status_code == 200
    data = r.json()
    assert data["monthly_free_eur"] == 1000.0
    assert data["above_monthly_rate"] == pytest.approx(0.01)
    assert data["weekend_rate"] == pytest.approx(0.01)


@pytest.mark.asyncio
async def test_update_fx_commission_null_clears_params(client, db_session):
    """PUT fx-commission with null monthly_free_eur disables monthly limit."""
    pid = await create_portfolio(client, "FXClear")
    acc = await create_broker(client, pid, name="Generic FX")
    acc_id = acc["id"]

    r = await client.put(f"/api/brokers/{acc_id}/fx-commission", json={
        "monthly_free_eur": None,
        "above_monthly_rate": 0.0,
        "weekend_rate": None,
    })
    assert r.status_code == 200
    assert r.json()["monthly_free_eur"] is None
    assert r.json()["weekend_rate"] is None


@pytest.mark.asyncio
async def test_update_fx_commission_not_found(client):
    """PUT fx-commission on non-existent account returns 404."""
    r = await client.put("/api/brokers/999999/fx-commission", json={
        "monthly_free_eur": 500.0,
        "above_monthly_rate": 0.02,
        "weekend_rate": None,
    })
    assert r.status_code == 404
