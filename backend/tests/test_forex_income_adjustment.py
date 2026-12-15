# SPDX-License-Identifier: AGPL-3.0-or-later
"""Issue #179: income booked on a forex ticker (e.g. interest credited in JPY on JPYEUR=X)
must increase that forex position, in the Dashboard holdings, the historical holdings and
the per-broker summary."""

import pytest
from datetime import date

from app.models.portfolio import Portfolio
from app.models.broker import Broker
from app.models.product import Product
from app.models.price import AssetPrice
from app.models.transaction import Transaction
from app.models.portfolio_account import PortfolioAccount
from app.services.price_service import get_forex_position_adjustments


async def _setup(db_session, suffix, n_brokers=1):
    portfolio = Portfolio(name=f"FxInc-{suffix}")
    db_session.add(portfolio)
    await db_session.flush()
    brokers = []
    for i in range(n_brokers):
        b = Broker(name=f"Broker{i}-{suffix}", currency="EUR")
        db_session.add(b)
        await db_session.flush()
        db_session.add(PortfolioAccount(portfolio_id=portfolio.id, broker_id=b.id))
        brokers.append(b)
    fx = f"JPYEUR=X.{suffix}"
    fee = f"FRAIS.INTNEG.JPY.{suffix}"
    db_session.add(Product(ticker=fx, name="JPY/EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker=fee, name="Frais JPY", category="Frais", currency="JPY"))
    db_session.add(AssetPrice(ticker=fx, date=date(2025, 1, 1), price=0.006, currency="EUR", source="yfinance"))
    await db_session.flush()
    return portfolio.id, brokers, fx, fee


def _tx(pid, broker, d, type_, ticker, amount, currency="JPY", quantity=None):
    return Transaction(
        portfolio_id=pid, account_id=broker.id, date=d, type=type_, ticker=ticker,
        currency=currency, exchange_rate=0.006,
        quantity=amount if quantity is None else quantity, unit_price=1.0, unit_price_eur=0.006,
        total_amount=amount, total_amount_eur=amount * 0.006,
    )


async def _dashboard_qty(client, pid, ticker):
    r = await client.get("/api/dashboard/holdings", params={"portfolio_id": pid})
    assert r.status_code == 200
    pos = next((p for p in r.json() if p["ticker"] == ticker), None)
    return None if pos is None else pos["quantity"]


async def _broker_qty(client, pid, broker, ticker):
    r = await client.get("/api/brokers/summary", params={"portfolio_id": pid})
    assert r.status_code == 200
    data = next(b for b in r.json() if b["name"] == broker.name)
    pos = next((p for p in data["positions"] if p["ticker"] == ticker), None)
    return None if pos is None else pos["quantity"]


@pytest.mark.asyncio
async def test_income_increases_forex_position(client, db_session):
    pid, (b,), fx, _ = await _setup(db_session, f"inc-{id(db_session)}")
    db_session.add(_tx(pid, b, date(2025, 1, 1), "Actif", fx, 100_000.0))
    db_session.add(_tx(pid, b, date(2025, 2, 1), "Revenu", fx, 50.0, quantity=1.0))
    await db_session.flush()

    assert await _dashboard_qty(client, pid, fx) == pytest.approx(100_050.0)
    assert await _broker_qty(client, pid, b, fx) == pytest.approx(100_050.0)


@pytest.mark.asyncio
async def test_income_fee_and_full_sale_lands_at_zero(client, db_session):
    """The issue's scenario: 100 000 JPY bought, 50 interest, 3 fee, then the 100 047
    really on the account sold. The app used to show the position at -50 (hidden, but
    wrong); it must now be fully closed in both views."""
    pid, (b,), fx, fee = await _setup(db_session, f"zero-{id(db_session)}")
    db_session.add(_tx(pid, b, date(2025, 1, 1), "Actif", fx, 100_000.0))
    db_session.add(_tx(pid, b, date(2025, 2, 1), "Revenu", fx, 50.0, quantity=1.0))
    db_session.add(_tx(pid, b, date(2025, 2, 2), "Frais", fee, -3.0, quantity=-1.0))
    db_session.add(_tx(pid, b, date(2025, 3, 1), "Actif", fx, -100_047.0))
    await db_session.flush()

    assert await _dashboard_qty(client, pid, fx) is None
    assert await _broker_qty(client, pid, b, fx) is None


@pytest.mark.asyncio
async def test_position_held_only_thanks_to_income(client, db_session):
    """Actif rows net to exactly zero; the interest left on the account is the whole
    position. Both views used to drop the ticker before applying any adjustment."""
    pid, (b,), fx, _ = await _setup(db_session, f"only-{id(db_session)}")
    db_session.add(_tx(pid, b, date(2025, 1, 1), "Actif", fx, 100_000.0))
    db_session.add(_tx(pid, b, date(2025, 2, 1), "Revenu", fx, 50.0, quantity=1.0))
    db_session.add(_tx(pid, b, date(2025, 3, 1), "Actif", fx, -100_000.0))
    await db_session.flush()

    assert await _dashboard_qty(client, pid, fx) == pytest.approx(50.0)
    assert await _broker_qty(client, pid, b, fx) == pytest.approx(50.0)


@pytest.mark.asyncio
async def test_income_is_per_broker_in_summary_and_pooled_in_dashboard(client, db_session):
    pid, (b0, b1), fx, _ = await _setup(db_session, f"two-{id(db_session)}", n_brokers=2)
    db_session.add(_tx(pid, b0, date(2025, 1, 1), "Actif", fx, 100_000.0))
    db_session.add(_tx(pid, b1, date(2025, 1, 1), "Actif", fx, 20_000.0))
    db_session.add(_tx(pid, b1, date(2025, 2, 1), "Revenu", fx, 30.0, quantity=1.0))
    await db_session.flush()

    assert await _dashboard_qty(client, pid, fx) == pytest.approx(120_030.0)
    assert await _broker_qty(client, pid, b0, fx) == pytest.approx(100_000.0)
    assert await _broker_qty(client, pid, b1, fx) == pytest.approx(20_030.0)


@pytest.mark.asyncio
async def test_income_respects_as_of_in_history(client, db_session):
    pid, (b,), fx, _ = await _setup(db_session, f"asof-{id(db_session)}")
    db_session.add(_tx(pid, b, date(2025, 1, 1), "Actif", fx, 100_000.0))
    db_session.add(_tx(pid, b, date(2025, 2, 1), "Revenu", fx, 50.0, quantity=1.0))
    await db_session.flush()

    async def qty_on(d):
        r = await client.get("/api/dashboard/holdings/history",
                             params={"portfolio_id": pid, "snap_date": d.isoformat()})
        assert r.status_code == 200
        return next(p for p in r.json() if p["ticker"] == fx)["quantity"]

    assert await qty_on(date(2025, 1, 15)) == pytest.approx(100_000.0)
    assert await qty_on(date(2025, 2, 15)) == pytest.approx(100_050.0)


@pytest.mark.asyncio
async def test_dividend_on_a_share_does_not_change_share_count(client, db_session):
    """A Revenu row on a foreign-currency share (a USD dividend) is not a forex position:
    the Cash filter must keep it out of the adjustment."""
    pid, (b,), _, _ = await _setup(db_session, f"div-{id(db_session)}")
    share = f"SHARE.US.{id(db_session)}"
    db_session.add(Product(ticker=share, name="US share", category="Actif", instrument_type="Action", currency="USD"))
    db_session.add(AssetPrice(ticker=share, date=date(2025, 1, 1), price=100.0, currency="USD", source="yfinance"))
    await db_session.flush()
    db_session.add(_tx(pid, b, date(2025, 1, 1), "Actif", share, -1000.0, currency="USD", quantity=-10.0))
    db_session.add(_tx(pid, b, date(2025, 2, 1), "Revenu", share, 25.0, currency="USD", quantity=1.0))
    await db_session.flush()

    assert await _dashboard_qty(client, pid, share) == pytest.approx(10.0)
    assert await _broker_qty(client, pid, b, share) == pytest.approx(10.0)


@pytest.mark.asyncio
async def test_income_in_another_currency_is_ignored(db_session):
    """Only income booked in the position's own currency counts as units of it."""
    pid, (b,), fx, _ = await _setup(db_session, f"eur-{id(db_session)}")
    db_session.add(_tx(pid, b, date(2025, 1, 1), "Actif", fx, 100_000.0))
    db_session.add(_tx(pid, b, date(2025, 2, 1), "Revenu", fx, 7.0, currency="EUR", quantity=1.0))
    db_session.add(_tx(pid, b, date(2025, 2, 2), "Revenu", fx, 40.0, quantity=1.0))
    await db_session.flush()

    assert await get_forex_position_adjustments(db_session, pid, [fx]) == {fx: pytest.approx(40.0)}
    assert await get_forex_position_adjustments(db_session, pid, [fx], group_by_account=True) == {
        (b.id, fx): pytest.approx(40.0)
    }
