# SPDX-License-Identifier: AGPL-3.0-or-later
"""
GET /api/brokers/summary with foreign currencies: spot-rate conversion, forex (XXXEUR=X)
positions and the foreign-currency fees deducted from them.
"""

import pytest
from datetime import date

from sqlalchemy import select

from app.models.product import Product
from app.models.price import AssetPrice
from app.models.transaction import Transaction

from tests.factories import add_broker_account, add_portfolio
from tests.helpers import create_portfolio


# ---------------------------------------------------------------------------
# GET /api/brokers/summary: foreign currencies and forex positions
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_summary_with_usd_position(client, db_session):
    """
    Lines 143-172: a non-EUR position requires spot-rate conversion via to_eur.
    Inserting a USD ticker with a USDEUR=X spot rate should produce correct EUR value.
    """
    suffix = id(db_session)
    uid = await create_portfolio(client, f"AccSum-USD-{suffix}")

    acc = await add_broker_account(db_session, uid, "IBKR", "USD")

    ticker = f"AAPL.{suffix}"
    db_session.add(Product(ticker=ticker, name="Apple", category="Actif", currency="USD"))
    await db_session.flush()

    # Ensure USDEUR=X product exists (required by FK for AssetPrice)
    fx_ticker = "USDEUR=X"
    existing_fx = await db_session.execute(select(Product).where(Product.ticker == fx_ticker))
    if not existing_fx.scalar_one_or_none():
        db_session.add(Product(ticker=fx_ticker, name="USD/EUR", category="Actif", instrument_type="Cash", currency="EUR"))
        await db_session.flush()

    # Buy 10 shares at 200 USD
    db_session.add(Transaction(
        portfolio_id=uid, account_id=acc.id,
        date=date(2025, 5, 1), type="Actif", ticker=ticker,
        currency="USD", exchange_rate=0.92,
        quantity=-10.0, unit_price=200.0, unit_price_eur=184.0,
        total_amount=-2000.0, total_amount_eur=-1840.0,
    ))
    await db_session.flush()

    # Price in USD with a spot rate
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 5, 1),
                               price=200.0, currency="USD", source="yfinance"))
    # Spot rate: USDEUR=X (1 USD = 0.92 EUR)
    db_session.add(AssetPrice(ticker=fx_ticker, date=date(2025, 5, 1),
                               price=0.92, currency="EUR", source="yfinance"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": uid})
    assert r.status_code == 200
    summaries = r.json()
    assert len(summaries) == 1
    positions = summaries[0]["positions"]
    # Should have the USD position
    usd_pos = next((p for p in positions if p["ticker"] == ticker), None)
    assert usd_pos is not None
    # 10 units × 200 USD × 0.92 = 1840 EUR
    assert usd_pos["value_eur"] == pytest.approx(1840.0, rel=0.01)


@pytest.mark.asyncio
async def test_jpyeur_cash_position_no_double_conversion(client, db_session):
    """
    Regression: when JPYEUR=X has currency='EUR' in asset_prices, to_eur()
    returns the rate directly (0.0054) instead of multiplying it by itself again.

    Correct:   5_716_779 JPY × 0.0054 EUR/JPY = 30_870.61 €
    Old bug:   5_716_779 × (0.0054 × 0.0054)  =    166.70 €

    The fix: store currency='EUR' for forex *EUR=X tickers so to_eur() skips
    conversion (price IS already in EUR).
    """
    uid = id(db_session)

    portfolio = await add_portfolio(db_session, f"JPYFix-{uid}")

    account = await add_broker_account(db_session, portfolio.id, "Revolut", "EUR")

    product = Product(ticker="JPYEUR=X", name="JPY / EUR",
                      category="Actif", instrument_type="Cash", currency="EUR")  # EUR — the fix
    db_session.add(product)
    await db_session.flush()

    jpyeur_rate = 0.0054  # 1 JPY = 0.0054 EUR
    db_session.add(AssetPrice(ticker="JPYEUR=X", date=date(2026, 5, 16),
                              price=jpyeur_rate, currency="EUR", source="yfinance"))
    await db_session.flush()

    jpy_qty = 5_716_779.0
    db_session.add(Transaction(
        portfolio_id=portfolio.id, account_id=account.id,
        date=date(2026, 1, 1), type="Actif", ticker="JPYEUR=X",
        currency="EUR", exchange_rate=1.0,
        quantity=jpy_qty, unit_price=jpyeur_rate, unit_price_eur=jpyeur_rate,
        total_amount=jpy_qty * jpyeur_rate,
        total_amount_eur=jpy_qty * jpyeur_rate,
    ))
    await db_session.flush()

    r = await client.get("/api/brokers/summary",
                         params={"portfolio_id": portfolio.id})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 1
    positions = data[0]["positions"]
    assert len(positions) == 1
    pos = positions[0]

    expected_eur = round(jpy_qty * jpyeur_rate, 2)  # 30_870.61
    assert abs(pos["value_eur"] - expected_eur) < 0.02, (
        f"Regression JPYEUR=X double-conversion: "
        f"got {pos['value_eur']} € instead of {expected_eur} €. "
        f"Fix: asset_prices.currency must be 'EUR' for *EUR=X tickers."
    )
    # Sanity: old bug would give ~166.70
    assert pos["value_eur"] > 1000, (
        f"Value {pos['value_eur']} € looks like the double-conversion bug "
        f"(expected ~30 870 €)"
    )


@pytest.mark.asyncio
async def test_summary_forex_deducts_foreign_currency_fees(client, db_session):
    """
    Regression: fees charged in a foreign currency (e.g. FRAIS.COURTAGE.JPY)
    were excluded from the JPYEUR=X position quantity in the accounts summary
    because get_accounts_summary() filtered type='Actif' only.

    total_amount of fee transactions in the foreign currency must be subtracted
    from the matching forex (Cash) position per broker.
    """
    suffix = f"fee-{id(db_session)}"
    portfolio = await add_portfolio(db_session, f"FeePortfolio-{suffix}")
    pid = portfolio.id

    broker = await add_broker_account(db_session, pid, f"Revolut-{suffix}", "EUR", wallets={"EUR": 0.0})

    jpyeur_ticker = f"JPYEUR=X.{suffix}"
    fee_ticker = f"FRAIS.COURTAGE.JPY.{suffix}"
    db_session.add(Product(ticker=jpyeur_ticker, name="JPY/EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker=fee_ticker, name="JPY Fee", category="Fee", currency="JPY"))
    await db_session.flush()

    # Buy 300,000 JPY
    db_session.add(Transaction(
        portfolio_id=pid, account_id=broker.id,
        date=date(2025, 6, 1), type="Actif", ticker=jpyeur_ticker,
        currency="JPY", exchange_rate=0.006,
        quantity=300_000.0, unit_price=1.0, unit_price_eur=0.006,
        total_amount=300_000.0, total_amount_eur=1800.0,
    ))
    # Fee: 185 JPY
    db_session.add(Transaction(
        portfolio_id=pid, account_id=broker.id,
        date=date(2025, 6, 2), type="Frais", ticker=fee_ticker,
        currency="JPY", exchange_rate=0.006,
        quantity=-1.0, unit_price=185.0, unit_price_eur=1.11,
        total_amount=-185.0, total_amount_eur=-1.11,
    ))
    db_session.add(AssetPrice(ticker=jpyeur_ticker, date=date(2025, 6, 2),
                               price=0.006, currency="EUR", source="yfinance"))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": pid})
    assert r.status_code == 200
    broker_data = next((b for b in r.json() if b["name"] == f"Revolut-{suffix}"), None)
    assert broker_data is not None
    pos = next((p for p in broker_data["positions"] if p["ticker"] == jpyeur_ticker), None)
    assert pos is not None
    # 300,000 - 185 = 299,815 JPY (fee deducted from forex position)
    assert pos["quantity"] == pytest.approx(299_815.0, rel=0.001)


@pytest.mark.asyncio
async def test_summary_forex_fee_with_fully_sold_position(client, db_session):
    """
    Broker A holds JPYEUR=X (still open). Broker B bought and fully sold the same ticker,
    with a fee booked against broker B after the position was closed. Since #179 the
    summary keeps zero-sum (account, ticker) pairs until the forex adjustment has run (a
    position can be held thanks to its income alone); broker B's fee must clamp its closed
    position at 0, drop it from the summary, and never leak into broker A's own position.
    """
    suffix = f"sold-jpy-{id(db_session)}"
    portfolio = await add_portfolio(db_session, f"SoldJPY-{suffix}")
    pid = portfolio.id

    broker_open = await add_broker_account(db_session, pid, f"Revolut-{suffix}", "EUR")
    broker_closed = await add_broker_account(db_session, pid, f"MUFG-{suffix}", "JPY")

    jpyeur_ticker = f"JPYEUR.SOLD.{suffix}"
    fee_ticker = f"FRAIS.JPY.SOLD.{suffix}"
    db_session.add(Product(ticker=jpyeur_ticker, name="JPY/EUR closed", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(Product(ticker=fee_ticker, name="JPY Fee closed", category="Fee", currency="JPY"))
    await db_session.flush()

    # Broker A: still holds 100k JPY (keeps the ticker in the combined held-ticker set)
    db_session.add(Transaction(
        portfolio_id=pid, account_id=broker_open.id,
        date=date(2025, 6, 1), type="Actif", ticker=jpyeur_ticker,
        currency="JPY", exchange_rate=0.006,
        quantity=100_000.0, unit_price=1.0, unit_price_eur=0.006,
        total_amount=100_000.0, total_amount_eur=600.0,
    ))
    # Broker B: buy 300k JPY, then sell all 300k → net qty = 0 for this account
    db_session.add(Transaction(
        portfolio_id=pid, account_id=broker_closed.id,
        date=date(2025, 6, 1), type="Actif", ticker=jpyeur_ticker,
        currency="JPY", exchange_rate=0.006,
        quantity=300_000.0, unit_price=1.0, unit_price_eur=0.006,
        total_amount=300_000.0, total_amount_eur=1800.0,
    ))
    db_session.add(Transaction(
        portfolio_id=pid, account_id=broker_closed.id,
        date=date(2025, 6, 3), type="Actif", ticker=jpyeur_ticker,
        currency="JPY", exchange_rate=0.006,
        quantity=-300_000.0, unit_price=1.0, unit_price_eur=0.006,
        total_amount=-300_000.0, total_amount_eur=-1800.0,
    ))
    # Fee booked against broker B, after broker B's position is fully closed
    db_session.add(Transaction(
        portfolio_id=pid, account_id=broker_closed.id,
        date=date(2025, 6, 2), type="Frais", ticker=fee_ticker,
        currency="JPY", exchange_rate=0.006,
        quantity=-1.0, unit_price=185.0, unit_price_eur=1.11,
        total_amount=-185.0, total_amount_eur=-1.11,
    ))
    await db_session.flush()

    r = await client.get("/api/brokers/summary", params={"portfolio_id": pid})
    assert r.status_code == 200
    body = r.json()

    # Broker B's position is fully closed — should not appear, and broker B's fee must
    # never leak into broker A's own (unrelated) position.
    broker_b_data = next((b for b in body if b["name"] == f"MUFG-{suffix}"), None)
    assert broker_b_data is not None
    assert [p for p in broker_b_data["positions"] if p["ticker"] == jpyeur_ticker] == []

    broker_a_data = next((b for b in body if b["name"] == f"Revolut-{suffix}"), None)
    assert broker_a_data is not None
    pos_a = next((p for p in broker_a_data["positions"] if p["ticker"] == jpyeur_ticker), None)
    assert pos_a is not None
    assert pos_a["quantity"] == pytest.approx(100_000.0, rel=0.001)
