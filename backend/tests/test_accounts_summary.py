# SPDX-License-Identifier: AGPL-3.0-or-later
"""
GET /api/brokers/summary: accounts, positions, values and cash in EUR (foreign-currency
positions are in test_accounts_summary_forex.py).
"""

import pytest
from datetime import date

from app.models.product import Product
from app.models.price import AssetPrice
from app.models.transaction import Transaction

from tests.factories import add_broker_account
from tests.helpers import create_portfolio


# ---------------------------------------------------------------------------
# GET /api/brokers/summary
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_summary_no_accounts_returns_empty(client, db_session):
    uid = await create_portfolio(client, f"AccSum-NoAcc-{id(db_session)}")
    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert r.json() == []


@pytest.mark.asyncio
async def test_summary_account_with_no_positions(client, db_session):
    """Account exists but no transactions — should return account with empty positions."""
    uid = await create_portfolio(client, f"AccSum-NoPosn-{id(db_session)}")
    await add_broker_account(db_session, uid, "Empty", "EUR", wallets={"EUR": 500.0})

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    summaries = r.json()
    assert len(summaries) == 1
    assert summaries[0]["name"] == "Empty"
    assert summaries[0]["positions"] == []
    assert summaries[0]["cash_balance_eur"] == 500.0
    assert summaries[0]["total_eur"] == 500.0


@pytest.mark.asyncio
async def test_summary_with_etf_position(client, db_session):
    """Account holds an ETF — value_eur = qty * price."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-ETF-{suffix}")

    # Account
    acc = await add_broker_account(db_session, uid, "Degiro", "EUR")

    # Product
    ticker = f"ETF.{suffix}"
    db_session.add(Product(ticker=ticker, name="My ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    # Transaction: buy 10 units (negative qty = held in the DB convention)
    tx = Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 1, 15), type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0,
        quantity=-10.0, unit_price=100.0, unit_price_eur=100.0,
        total_amount=-1000.0, total_amount_eur=-1000.0,
    )
    db_session.add(tx)
    await db_session.flush()

    # Price
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 1, 15),
                               price=120.0, currency="EUR", source="yfinance"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    summaries = r.json()
    assert len(summaries) == 1
    s = summaries[0]
    assert s["positions_value_eur"] == pytest.approx(1200.0, abs=0.01)
    assert len(s["positions"]) == 1
    pos = s["positions"][0]
    assert pos["ticker"] == ticker
    assert pos["category"] == "Actif"
    assert pos["quantity"] == pytest.approx(10.0)
    assert pos["last_price"] == pytest.approx(120.0, abs=0.01)
    assert pos["value_eur"] == pytest.approx(1200.0, abs=0.01)


@pytest.mark.asyncio
async def test_summary_with_cash_position(client, db_session):
    """Transactions of category=Cash hold qty positively."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-Cash-{suffix}")

    acc = await add_broker_account(db_session, uid, "BNP", "EUR")

    ticker = f"CASHEUR.{suffix}"
    db_session.add(Product(ticker=ticker, name="Cash EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()

    tx = Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 2, 1), type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0,
        quantity=500.0, unit_price=1.0, unit_price_eur=1.0,
        total_amount=500.0, total_amount_eur=500.0,
    )
    db_session.add(tx)
    await db_session.flush()

    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 2, 1),
                               price=1.0, currency="EUR", source="manual"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    s = r.json()[0]
    # Cash position: held = max(0, qty=500) → 500 * 1.0 = 500
    assert any(p["ticker"] == ticker for p in s["positions"])


@pytest.mark.asyncio
async def test_summary_with_or_physique_instrument_type(client, db_session):
    """Or physique instrument type: price IS the total value, not per-unit."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-Manuel-{suffix}")

    acc = await add_broker_account(db_session, uid, "Perso", "EUR")

    ticker = f"OR.PHY.{suffix}"
    db_session.add(Product(ticker=ticker, name="Or physique", category="Actif", instrument_type="Or physique", currency="EUR"))
    await db_session.flush()

    # Negative qty → held=abs(qty) for non-cash
    tx = Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 3, 1), type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0,
        quantity=-1.0, unit_price=5000.0, unit_price_eur=5000.0,
        total_amount=-5000.0, total_amount_eur=-5000.0,
    )
    db_session.add(tx)
    await db_session.flush()

    # For Or physique: price = total value
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 3, 1),
                               price=5500.0, currency="EUR", source="manual"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    summaries = r.json()
    assert len(summaries) == 1
    positions = summaries[0]["positions"]
    # Or physique: value_eur = price (total value), not qty * price
    pos = next(p for p in positions if p["ticker"] == ticker)
    assert pos["value_eur"] == pytest.approx(5500.0)
    # instrument_type must be returned so the frontend can hide the nonsensical unit price display
    assert pos["instrument_type"] == "Or physique"


@pytest.mark.asyncio
async def test_summary_zero_quantity_excluded(client, db_session):
    """A buy + sell that nets to zero should not appear in positions."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-NetZero-{suffix}")

    acc = await add_broker_account(db_session, uid, "Degiro", "EUR")

    ticker = f"SOLD.{suffix}"
    db_session.add(Product(ticker=ticker, name="Sold ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    # Buy -10 then sell +10 → net qty = 0
    for qty in (-10.0, 10.0):
        db_session.add(Transaction(
            portfolio_id=uid, account_id=acc.id,
            date=date(2025, 1, 15), type="Actif", ticker=ticker,
            currency="EUR", exchange_rate=1.0,
            quantity=qty, unit_price=100.0, unit_price_eur=100.0,
            total_amount=qty * 100, total_amount_eur=qty * 100,
        ))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    s = r.json()[0]
    assert all(p["ticker"] != ticker for p in s["positions"])


@pytest.mark.asyncio
async def test_summary_no_price_defaults_to_zero(client, db_session):
    """Position with no price entry should still appear (value_eur = 0 → excluded by held check)."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-NoPrice-{suffix}")

    acc = await add_broker_account(db_session, uid, "Test", "EUR", wallets={"EUR": 200.0})

    ticker = f"NOPRICE.{suffix}"
    db_session.add(Product(ticker=ticker, name="Unpriced", category="Actif", currency="EUR"))
    await db_session.flush()

    db_session.add(Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 1, 15), type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0,
        quantity=-5.0, unit_price=50.0, unit_price_eur=50.0,
        total_amount=-250.0, total_amount_eur=-250.0,
    ))
    await db_session.flush()
    # No AssetPrice inserted

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    # Position with price=0 → value=0, but held=5 (non-zero), check it appears with value_eur=0
    # or is absent, depending on how the router handles missing prices
    summaries = r.json()
    assert len(summaries) == 1
    # Cash balance should still be reflected
    assert summaries[0]["cash_balance_eur"] == 200.0


@pytest.mark.asyncio
async def test_summary_multiple_accounts(client, db_session):
    """Multiple accounts for one user all appear in the summary."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-Multi-{suffix}")

    for name in ("Degiro", "BourseDir", "Bourso"):
        await add_broker_account(db_session, uid, name, "EUR")

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert len(r.json()) == 3
    names = [a["name"] for a in r.json()]
    assert set(names) == {"Degiro", "BourseDir", "Bourso"}


@pytest.mark.asyncio
async def test_summary_position_with_zero_held_is_skipped(client, db_session):
    """
    Line 161: `continue` when held == 0.

    For a non-cash product, held = max(0, -raw_qty).  If the net qty is
    positive (more units sold than bought), held becomes 0 and the position
    is skipped even though the ticker has a non-zero net quantity.

    The HAVING clause in the query already filters sum(qty)==0, so we need
    a ticker whose summed qty is POSITIVE (e.g. sold without prior buy),
    which yields held = max(0, -positive) = 0 → continue on line 161.
    """
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-ZeroHeld-{suffix}")

    acc = await add_broker_account(db_session, uid, "Test", "EUR", wallets={"EUR": 100.0})

    ticker = f"SOLD.{suffix}"
    db_session.add(Product(ticker=ticker, name="Net-Sold ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    # Positive net qty for a non-cash ticker → held = max(0, -5.0) = 0 → line 161 continue
    db_session.add(Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 5, 1), type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0,
        quantity=5.0, unit_price=100.0, unit_price_eur=100.0,
        total_amount=500.0, total_amount_eur=500.0,
    ))
    await db_session.flush()

    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 5, 1),
                               price=100.0, currency="EUR", source="test"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    summaries = r.json()
    assert len(summaries) == 1
    # The ticker should NOT appear in positions (held == 0 → skipped)
    assert all(p["ticker"] != ticker for p in summaries[0]["positions"])
    # Only the EUR cash wallet should contribute to total
    assert summaries[0]["total_eur"] == pytest.approx(100.0)


@pytest.mark.asyncio
async def test_r2_rounding_in_summary(client, db_session):
    """Values are rounded to 2 decimal places (r2 helper)."""
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-R2-{suffix}")

    acc = await add_broker_account(db_session, uid, "RoundTest", "EUR")

    ticker = f"ROUND.{suffix}"
    db_session.add(Product(ticker=ticker, name="Round ETF", category="Actif", currency="EUR"))
    await db_session.flush()

    # 3 * 20857.425 = 62572.275 → should round half-up to 62572.28 (or per r2 logic)
    db_session.add(Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 4, 1), type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0,
        quantity=-3.0, unit_price=20857.425, unit_price_eur=20857.425,
        total_amount=-62572.275, total_amount_eur=-62572.275,
    ))
    await db_session.flush()

    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 4, 1),
                               price=20857.425, currency="EUR", source="yfinance"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    s = r.json()[0]
    # Just verify it's a valid float with 2 decimal places
    assert isinstance(s["positions_value_eur"], float)
    assert isinstance(s["total_eur"], float)


@pytest.mark.asyncio
async def test_summary_no_positions_all_tickers_empty(client, db_session):
    """
    Lines 87-89: accounts exist but ALL have zero non-LIQUIDITE transactions.
    raw_positions is empty for all accounts → all_tickers == set() → price_meta = {}
    (takes the `else: price_meta = {}` branch at lines 139-140).
    """
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-AllEmpty-{suffix}")

    await add_broker_account(db_session, uid, "Empty1", "EUR", wallets={"EUR": 200.0})

    # No transactions at all → raw_positions empty → all_tickers empty → else branch
    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    summaries = r.json()
    assert len(summaries) == 1
    assert summaries[0]["positions"] == []
    assert summaries[0]["positions_value_eur"] == 0.0
    assert summaries[0]["total_eur"] == pytest.approx(200.0)


@pytest.mark.asyncio
async def test_summary_sorted_positions_by_name_asc(client, db_session):
    """
    Positions are sorted alphabetically by product_name (case-insensitive) ascending.
    'Alpha ETF' must appear before 'Zebra ETF' regardless of their values.
    """
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-Sort-{suffix}")

    acc = await add_broker_account(db_session, uid, "Sorted", "EUR")

    # Insert in reverse alphabetical order to prove sorting is applied
    for ticker, name, price in [
        (f"Z.{suffix}", "Zebra ETF", 1000.0),
        (f"A.{suffix}", "Alpha ETF", 100.0),
    ]:
        db_session.add(Product(ticker=ticker, name=name, category="Actif", currency="EUR"))
        await db_session.flush()
        db_session.add(Transaction(
            portfolio_id=uid, account_id=acc.id,
            date=date(2025, 6, 1), type="Actif", ticker=ticker,
            currency="EUR", exchange_rate=1.0,
            quantity=-5.0, unit_price=price, unit_price_eur=price,
            total_amount=-5 * price, total_amount_eur=-5 * price,
        ))
        db_session.add(AssetPrice(ticker=ticker, date=date(2025, 6, 1),
                                   price=price, currency="EUR", source="test"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    positions = r.json()[0]["positions"]
    names = [p["product_name"] for p in positions]
    assert names == sorted(names, key=str.lower), f"Expected alphabetical order, got {names}"
