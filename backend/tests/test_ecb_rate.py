# SPDX-License-Identifier: AGPL-3.0-or-later
"""ECB reference rate proxy (app/services/ecb_service.py, GET /api/prices/ecb-rate). The ECB
is never called: httpx gets a mock transport serving the ECB's jsondata shape."""
from datetime import date, timedelta

import httpx
import pytest

from app.services import ecb_service


def _ecb_body(value, day="2026-02-27"):
    return {
        "dataSets": [{"series": {"0:0:0:0:0": {"observations": {"0": [value, 0, 0, None, None]}}}}],
        "structure": {"dimensions": {"observation": [{"values": [{"id": day}]}]}},
    }


@pytest.fixture
def ecb(monkeypatch):
    """Routes ecb_service's httpx client to a handler the test sets; records the requests."""
    state = {"handler": lambda request: httpx.Response(200, json=_ecb_body(1.25)), "requests": []}

    def handler(request):
        state["requests"].append(request)
        return state["handler"](request)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(ecb_service.httpx, "AsyncClient",
                        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    return state


async def test_rate_is_inverted_to_eur_per_unit_and_dated(client, ecb):
    r = await client.get("/api/prices/ecb-rate", params={"currency": "usd", "date": "2026-03-01"})
    assert r.status_code == 200
    assert r.json() == {"currency": "USD", "rate": 0.8, "ecb_value": 1.25, "ecb_date": "2026-02-27"}
    sent = ecb["requests"][0]
    assert sent.url.path.endswith("/EXR/D.USD.EUR.SP00.A")
    assert dict(sent.url.params) == {"endPeriod": "2026-03-01", "lastNObservations": "1", "format": "jsondata"}


async def test_small_rates_keep_six_significant_digits(client, ecb):
    ecb["handler"] = lambda request: httpx.Response(200, json=_ecb_body(173.92))
    r = await client.get("/api/prices/ecb-rate", params={"currency": "JPY", "date": "2026-12-15"})
    assert r.json()["rate"] == 0.00574977


async def test_eur_needs_no_lookup(client, ecb):
    r = await client.get("/api/prices/ecb-rate", params={"currency": "EUR", "date": "2026-03-02"})
    assert r.json()["rate"] == 1.0
    assert ecb["requests"] == []


async def test_future_date_is_refused(client, ecb):
    future = (date.today() + timedelta(days=1)).isoformat()
    r = await client.get("/api/prices/ecb-rate", params={"currency": "USD", "date": future})
    assert r.status_code == 400


async def test_bad_currency_code_is_a_422(client):
    r = await client.get("/api/prices/ecb-rate", params={"currency": "US1", "date": "2026-03-02"})
    assert r.status_code == 422


@pytest.mark.parametrize("handler, status", [
    (lambda request: httpx.Response(404, text="No results found."), 404),
    (lambda request: httpx.Response(500), 502),
    (lambda request: httpx.Response(200, json={"dataSets": []}), 502),
    (lambda request: httpx.Response(200, text="not json"), 502),
])
async def test_ecb_failures(client, ecb, handler, status):
    ecb["handler"] = handler
    r = await client.get("/api/prices/ecb-rate", params={"currency": "XXX", "date": "2026-03-02"})
    assert r.status_code == status


@pytest.mark.parametrize("error, shown", [
    (httpx.ConnectError("down"), "down"),
    (httpx.ReadTimeout(""), "ReadTimeout"),  # no message of its own: the error type is shown
])
async def test_unreachable_ecb_is_a_502(client, ecb, error, shown):
    def boom(request):
        raise error
    ecb["handler"] = boom
    r = await client.get("/api/prices/ecb-rate", params={"currency": "USD", "date": "2026-03-02"})
    assert r.status_code == 502
    assert r.json()["detail"]["params"] == {"error": shown}
