# SPDX-License-Identifier: AGPL-3.0-or-later
"""
A broker's trading settings (commission schedule, sale rate, fees in CUMP, allowed products,
default fee products, FX commission) are saved with the rest of its popup: on creation
(POST /api/brokers/) and by the single PUT /api/brokers/{id}, in one transaction.
"""

import pytest

from tests.helpers import create_broker, create_portfolio, create_product

SETTINGS = {
    "commission_schedule": [{"up_to": None, "type": "flat", "value": 3.0}],
    "commission_sale_rate": 0.03,
    "include_fees_in_cump": False,
    "allowed_tickers": ["STKA.PA", "LIQUIDITE.EURO"],
    "monthly_free_eur": 1000.0,
    "above_monthly_rate": 0.01,
    "weekend_rate": 0.005,
}


async def _broker(client, db_session, name="Example Broker") -> int:
    pid = await create_portfolio(client, f"{name}-{id(db_session)}")
    return (await create_broker(client, pid, name=name))["id"]


async def _get(client, broker_id: int) -> dict:
    return next(b for b in (await client.get("/api/brokers/")).json() if b["id"] == broker_id)


def _assert_settings(data: dict, expected: dict) -> None:
    for field, value in expected.items():
        assert data[field] == (pytest.approx(value) if isinstance(value, float) else value), field


async def test_new_broker_has_default_settings(client, db_session):
    data = await _get(client, await _broker(client, db_session))
    _assert_settings(data, {
        "commission_schedule": None, "commission_sale_rate": 0.0, "include_fees_in_cump": True,
        "allowed_tickers": None, "default_fee_tickers": None, "monthly_free_eur": None,
        "above_monthly_rate": 0.0, "weekend_rate": None,
    })


async def test_create_broker_with_every_setting(client, db_session):
    pid = await create_portfolio(client, f"CreateSettings-{id(db_session)}")
    await create_product(client, "FRAIS.COURTAGE.EUR", name="Courtage", category="Frais")
    r = await client.post("/api/brokers/", json={
        "name": "Full Broker", "portfolio_ids": [pid], "default_fee_tickers": ["FRAIS.COURTAGE.EUR"], **SETTINGS,
    })
    assert r.status_code == 201, r.text
    _assert_settings(r.json(), {**SETTINGS, "default_fee_tickers": ["FRAIS.COURTAGE.EUR"], "portfolio_ids": [pid]})


async def test_create_broker_with_an_unknown_fee_product_creates_nothing(client, db_session):
    pid = await create_portfolio(client, f"CreateBadFee-{id(db_session)}")
    r = await client.post("/api/brokers/", json={
        "name": "Refused Broker", "portfolio_ids": [pid], "default_fee_tickers": ["FRAIS.NOPE"],
    })
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "broker.unknown_fee_products"
    assert (await client.get("/api/brokers/", params={"portfolio_id": pid})).json() == []


async def test_one_put_saves_every_setting(client, db_session):
    broker_id = await _broker(client, db_session)
    r = await client.put(f"/api/brokers/{broker_id}", json={"name": "Renamed", **SETTINGS})
    assert r.status_code == 200, r.text
    _assert_settings(r.json(), {"name": "Renamed", **SETTINGS})
    _assert_settings(await _get(client, broker_id), {"name": "Renamed", **SETTINGS})


async def test_put_leaves_omitted_fields_unchanged(client, db_session):
    broker_id = await _broker(client, db_session)
    await client.put(f"/api/brokers/{broker_id}", json=SETTINGS)
    r = await client.put(f"/api/brokers/{broker_id}", json={"commission_sale_rate": 0.02})
    assert r.status_code == 200
    _assert_settings(r.json(), {**SETTINGS, "commission_sale_rate": 0.02})


@pytest.mark.parametrize("field", ["allowed_tickers", "monthly_free_eur", "weekend_rate", "default_fee_tickers"])
async def test_put_null_clears_a_nullable_setting(client, db_session, field):
    broker_id = await _broker(client, db_session)
    await create_product(client, "FRAIS.BOURSE.EUR", name="Bourse", category="Frais")
    await client.put(f"/api/brokers/{broker_id}", json={**SETTINGS, "default_fee_tickers": ["FRAIS.BOURSE.EUR"]})
    r = await client.put(f"/api/brokers/{broker_id}", json={field: None})
    assert r.status_code == 200
    assert r.json()[field] is None


@pytest.mark.parametrize("field", [
    "name", "is_cto", "portfolio_ids", "commission_schedule", "commission_sale_rate",
    "include_fees_in_cump", "above_monthly_rate",
])
async def test_put_rejects_null_for_a_required_setting(client, db_session, field):
    broker_id = await _broker(client, db_session)
    r = await client.put(f"/api/brokers/{broker_id}", json={field: None})
    assert r.status_code == 422
    (error,) = r.json()["detail"]
    assert error["type"] == "broker.value_required"
    assert error["loc"] == ["body", field]
    assert error["ctx"] == {"field": field}


async def test_put_default_fee_products(client, db_session):
    broker_id = await _broker(client, db_session)
    await create_product(client, "FRAIS.COURTAGE.EUR", name="Courtage", category="Frais")
    r = await client.put(f"/api/brokers/{broker_id}", json={"default_fee_tickers": ["FRAIS.COURTAGE.EUR"]})
    assert r.status_code == 200 and r.json()["default_fee_tickers"] == ["FRAIS.COURTAGE.EUR"]
    r = await client.put(f"/api/brokers/{broker_id}", json={"default_fee_tickers": []})
    assert r.status_code == 200 and r.json()["default_fee_tickers"] is None


async def test_put_portfolios_with_the_other_fields(client, db_session):
    broker_id = await _broker(client, db_session)
    other = await create_portfolio(client, f"OtherPortfolio-{id(db_session)}")
    r = await client.put(f"/api/brokers/{broker_id}", json={"portfolio_ids": [other], "commission_sale_rate": 0.01})
    assert r.status_code == 200, r.text
    assert r.json()["portfolio_ids"] == [other]
    assert r.json()["commission_sale_rate"] == pytest.approx(0.01)


async def test_a_refused_field_saves_nothing(client, db_session):
    """Before, each setting had its own request, committed on its own: one failure left the
    broker half-saved. Now a refused field (here an unknown fee product) rolls back the rest."""
    broker_id = await _broker(client, db_session)
    r = await client.put(f"/api/brokers/{broker_id}", json={
        "name": "Not Saved", **SETTINGS, "default_fee_tickers": ["FRAIS.NOPE"],
    })
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "broker.unknown_fee_products"
    data = await _get(client, broker_id)
    assert data["name"] == "Example Broker"
    _assert_settings(data, {"commission_sale_rate": 0.0, "allowed_tickers": None, "include_fees_in_cump": True})


async def test_put_on_an_unknown_broker_is_404(client):
    r = await client.put("/api/brokers/999999", json={"commission_sale_rate": 0.03})
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "broker.not_found"


@pytest.mark.parametrize("path", ["commission", "sale-rate", "include-fees", "fx-commission", "allowed-tickers", "default-fees"])
async def test_the_per_field_endpoints_are_gone(client, db_session, path):
    broker_id = await _broker(client, db_session)
    assert (await client.put(f"/api/brokers/{broker_id}/{path}", json={})).status_code in (404, 405)
