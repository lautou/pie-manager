# SPDX-License-Identifier: AGPL-3.0-or-later
"""
GET /api/snapshots/twrr: the per-position series (`positions` key), including flows
remapped to the next snapshot date.
"""

import pytest
from datetime import date

from sqlalchemy import select

from app.models.product import Product
from app.models.pool import PoolProduct
from app.models.price import AssetPrice
from app.models.transaction import Transaction
from tests.factories import ensure_product
from tests.snapshots_setup import add_daily, snapshot_setup


async def _name_position(db, ticker: str, name: str) -> None:
    """Give the setup's product the name its position is keyed by in the response, as an
    Actif (not Cash/Frais) product."""
    result = await db.execute(select(Product).where(Product.ticker == ticker))
    product = result.scalar_one()
    product.name = name
    product.category = "Actif"
    await db.flush()


# ---------------------------------------------------------------------------
# GET /api/snapshots/twrr: positions
# ---------------------------------------------------------------------------

async def test_twrr_positions_key_exists(client, db_session):
    """
    TWRR endpoint returns a 'positions' key when there are daily snapshots
    but no non-Cash/Frais transactions.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    # Add a daily snapshot so the endpoint doesn't early-return
    await add_daily(db_session, uid, pool_id, date(2025, 6, 2), 10_000,
                     off=10_000, pool_val=10_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # No transactions with non-Cash/Frais products → positions is empty dict
    assert body["positions"] == {}


async def test_twrr_positions_basic_computation(client, db_session):
    """
    TWRR positions: a single ETF position bought at 50, held for 2 days at 55.
    Positions key should contain the product name with TWRR starting at 100.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "Test ETF Position")

    snap_date1 = date(2025, 9, 1)
    snap_date2 = date(2025, 9, 2)

    # Buy 10 units on day 1 at 50 EUR
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date1,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    # Prices: day1 = 50, day2 = 55
    db_session.add(AssetPrice(ticker=ticker, date=snap_date1, price=50.0, currency="EUR", source="test"))
    db_session.add(AssetPrice(ticker=ticker, date=snap_date2, price=55.0, currency="EUR", source="test"))
    # Daily snapshots for both days
    await add_daily(db_session, uid, pool_id, snap_date1, 500.0, off=500.0, pool_val=500.0)
    await add_daily(db_session, uid, pool_id, snap_date2, 550.0, off=550.0, pool_val=550.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # The product name "Test ETF Position" should be the key
    positions = body["positions"]
    assert "Test ETF Position" in positions
    pos_series = positions["Test ETF Position"]
    assert len(pos_series) == 2
    assert pos_series[0]["index"] == pytest.approx(100.0)
    # Day 2: 55/50 = 1.10 → index = 110
    assert pos_series[1]["index"] == pytest.approx(110.0, rel=1e-2)


async def test_twrr_positions_inflow_neutralised(client, db_session):
    """
    TWRR positions: buying in two tranches neutralises the second purchase.
    Tranche 1: 10 units at 50 → 500
    Tranche 2: 10 more units at 50 → 1000 (inflow 500, price unchanged)
    TWRR day 2 should be ≈100 (inflow neutralised).
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "Tranche ETF")

    snap_date1 = date(2025, 10, 1)
    snap_date2 = date(2025, 10, 2)

    # Tranche 1: buy 10 units
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date1,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    # Tranche 2: buy 10 more units at same price
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date2,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    # Prices: same on both days
    db_session.add(AssetPrice(ticker=ticker, date=snap_date1, price=50.0, currency="EUR", source="test"))
    db_session.add(AssetPrice(ticker=ticker, date=snap_date2, price=50.0, currency="EUR", source="test"))
    # Daily snapshots
    await add_daily(db_session, uid, pool_id, snap_date1, 500.0, off=500.0, pool_val=500.0)
    await add_daily(db_session, uid, pool_id, snap_date2, 1000.0, off=1000.0, pool_val=1000.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    positions = body["positions"]
    assert "Tranche ETF" in positions
    pos_series = positions["Tranche ETF"]
    assert len(pos_series) == 2
    # Day 1: index = 100
    assert pos_series[0]["index"] == pytest.approx(100.0)
    # Day 2: V=1000, prev_V=500, flow=+500 → r = 1000/(500+500) = 1.0 → index = 100
    assert pos_series[1]["index"] == pytest.approx(100.0, abs=1.0)


async def test_twrr_positions_weekend_flow_remapped(client, db_session):
    """
    remap_flows: a transaction on a non-snapshot date is
    remapped to the next snapshot date.
    We have snapshots on Monday & Wednesday but a transaction on Tuesday
    (no Tuesday snapshot). The Tuesday flow should be remapped to Wednesday.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "Remap ETF")

    monday = date(2025, 11, 3)      # Monday — has snapshot
    tuesday = date(2025, 11, 4)     # Tuesday — NO snapshot, but has transaction
    wednesday = date(2025, 11, 5)   # Wednesday — has snapshot

    # Buy 10 units on Monday
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=monday,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=100.0, unit_price_eur=100.0,
        total_amount=-1000.0, total_amount_eur=-1000.0,
    ))
    # Buy 5 more units on Tuesday (no snapshot this day)
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=tuesday,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-5.0,
        unit_price=100.0, unit_price_eur=100.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    # Prices: 100 on all days
    db_session.add(AssetPrice(ticker=ticker, date=monday, price=100.0, currency="EUR", source="test"))
    db_session.add(AssetPrice(ticker=ticker, date=wednesday, price=100.0, currency="EUR", source="test"))
    # Snapshots on Monday and Wednesday only (not Tuesday)
    await add_daily(db_session, uid, pool_id, monday, 1000.0, off=1000.0, pool_val=1000.0)
    await add_daily(db_session, uid, pool_id, wednesday, 1500.0, off=1500.0, pool_val=1500.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    positions = body["positions"]
    # The position TWRR should exist for the product
    assert "Remap ETF" in positions
    pos_series = positions["Remap ETF"]
    # Index starts at 100 on Monday
    assert pos_series[0]["index"] == pytest.approx(100.0)
    # Wednesday: price unchanged, inflow remapped → TWRR ≈ 100
    # V_wed = 1500 (15 units × 100), prev_V = 1000, flow remapped to wed = 500
    # r = 1500 / (1000 + 500) = 1.0 → index = 100
    assert pos_series[1]["index"] == pytest.approx(100.0, abs=1.0)


async def test_twrr_positions_no_price_skipped(client, db_session):
    """
    If a ticker has transactions but no prices, it is skipped.
    The positions dict should be empty for this portfolio.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "No Price ETF")

    snap_date = date(2025, 12, 1)

    # Transaction exists
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    # NO prices in asset_prices → positions skipped
    await add_daily(db_session, uid, pool_id, snap_date, 500.0, off=500.0, pool_val=500.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # Ticker is skipped because prices_by_ticker is empty for this ticker
    assert "No Price ETF" not in body["positions"]


async def test_twrr_positions_price_after_snap_date_skipped(client, db_session):
    """If the first available price is after a snapshot date, that snapshot is skipped for
    the position (price not yet available)."""
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "Late Price ETF")

    snap_date1 = date(2025, 12, 2)  # Monday — snapshot
    snap_date2 = date(2025, 12, 3)  # Tuesday — snapshot
    price_date = date(2025, 12, 3)  # Price only available from Tuesday

    # Buy on day 1
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date1,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=100.0, unit_price_eur=100.0,
        total_amount=-1000.0, total_amount_eur=-1000.0,
    ))
    # Price only from day 2
    db_session.add(AssetPrice(ticker=ticker, date=price_date, price=100.0, currency="EUR", source="test"))
    await add_daily(db_session, uid, pool_id, snap_date1, 1000.0, off=1000.0, pool_val=1000.0)
    await add_daily(db_session, uid, pool_id, snap_date2, 1000.0, off=1000.0, pool_val=1000.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # Position has data starting from day 2 (price not available on day 1)
    pos_series = body["positions"]["Late Price ETF"]
    # Only one point (day 2), starting at 100
    assert [p["date"] for p in pos_series] == ["2025-12-03"]
    assert pos_series[0]["index"] == pytest.approx(100.0)


async def test_twrr_positions_or_physique_price_is_the_total_value(client, db_session):
    """An Or physique position's price is its total value, never multiplied by the units
    held: two 1-unit buys of 10k each, valued 10k then 22k (all units +10%), give +10%."""
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    gold_ticker = f"OR.PHYS.TWRR.{uid}"
    db_session.add(Product(
        ticker=gold_ticker, name="Or physique TWRR",
        category="Actif", instrument_type="Or physique", currency="EUR"
    ))
    await db_session.flush()

    db_session.add(PoolProduct(pool_id=pool_id, ticker=gold_ticker))
    await db_session.flush()

    snap_date1 = date(2025, 12, 8)
    snap_date2 = date(2025, 12, 9)

    # A 1-unit buy each day (negative quantity, like any non-Cash buy)
    for d in (snap_date1, snap_date2):
        db_session.add(Transaction(
            portfolio_id=uid, account_id=aid, date=d,
            type="Actif", ticker=gold_ticker, currency="EUR",
            exchange_rate=1.0, quantity=-1.0,
            unit_price=10_000.0, unit_price_eur=10_000.0,
            total_amount=-10_000.0, total_amount_eur=-10_000.0,
        ))
    db_session.add(AssetPrice(ticker=gold_ticker, date=snap_date1,
                              price=10_000.0, currency="EUR", source="manual"))
    db_session.add(AssetPrice(ticker=gold_ticker, date=snap_date2,
                              price=22_000.0, currency="EUR", source="manual"))
    await add_daily(db_session, uid, pool_id, snap_date1, 10_000.0, off=10_000.0, pool_val=10_000.0)
    await add_daily(db_session, uid, pool_id, snap_date2, 22_000.0, off=22_000.0, pool_val=22_000.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    pos_series = r.json()["positions"]["Or physique TWRR"]
    # 22k / (10k + 10k inflow) = +10%; 2 units x 22k would give 44k / 20k = index 220
    assert [p["index"] for p in pos_series] == [pytest.approx(100.0), pytest.approx(110.0)]


async def test_twrr_positions_all_zero_values_skipped(client, db_session):
    """
    When all position values are 0 (e.g. fully sold position),
    the ticker is skipped and not included in positions.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "Sold ETF")

    snap_date = date(2025, 12, 10)

    # Buy then immediately sell — net qty = 0
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=10.0,  # full sell
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=500.0, total_amount_eur=500.0,
    ))
    db_session.add(AssetPrice(ticker=ticker, date=snap_date, price=50.0, currency="EUR", source="test"))
    await add_daily(db_session, uid, pool_id, snap_date, 0.0, off=0.0, pool_val=0.0)
    # Add a second snapshot to avoid early return (need total_eur > 0)
    snap_date2 = date(2025, 12, 11)
    db_session.add(AssetPrice(ticker=ticker, date=snap_date2, price=50.0, currency="EUR", source="test"))
    await add_daily(db_session, uid, pool_id, snap_date2, 100.0, off=100.0, pool_val=100.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # All values are 0 → skipped
    assert "Sold ETF" not in body["positions"]


async def test_twrr_remap_flows_no_future_snapshot_drops_flow(client, db_session):
    """
    remap_flows edge case: if there is no snapshot after the transaction date,
    the flow is silently dropped.
    The TWRR still works correctly.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    await _name_position(db_session, ticker, "Post Snapshot ETF")

    snap_date = date(2025, 12, 15)
    future_tx_date = date(2025, 12, 20)  # After the last snapshot — no snapshot exists

    # Buy on snapshot day
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-10.0,
        unit_price=100.0, unit_price_eur=100.0,
        total_amount=-1000.0, total_amount_eur=-1000.0,
    ))
    # Buy after last snapshot — flow has no future snapshot, gets dropped
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=future_tx_date,
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-5.0,
        unit_price=100.0, unit_price_eur=100.0,
        total_amount=-500.0, total_amount_eur=-500.0,
    ))
    db_session.add(AssetPrice(ticker=ticker, date=snap_date, price=100.0, currency="EUR", source="test"))
    await add_daily(db_session, uid, pool_id, snap_date, 1000.0, off=1000.0, pool_val=1000.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # Should work without error; the future transaction flow is dropped
    assert "Post Snapshot ETF" in body["positions"]
    pos_series = body["positions"]["Post Snapshot ETF"]
    assert pos_series[0]["index"] == pytest.approx(100.0)


async def test_twrr_position_and_pool_sold_in_full_then_bought_again(client, db_session):
    """
    Regression: a position sold in full and bought again later (RSU vests) had its index cut
    at each new entry, and its pool's index fell to 0 on the exit day. Both now read the sale
    at its price and carry on from there.
    Buy 10 at 50, +10 % (55), sell all at 55, hold nothing, buy 4 at 100, +10 % (110).
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)
    await _name_position(db_session, ticker, "Vested shares")
    days = [date(2025, 3, d) for d in (3, 4, 5, 6)] + [date(2025, 9, d) for d in (1, 2)]
    trades = {days[0]: (-10.0, -500.0), days[2]: (10.0, 550.0), days[4]: (-4.0, -400.0)}
    for day, (qty, amount) in trades.items():
        db_session.add(Transaction(
            portfolio_id=uid, account_id=aid, date=day, type="Actif", ticker=ticker,
            currency="EUR", exchange_rate=1.0, quantity=qty, unit_price=abs(amount / qty),
            unit_price_eur=abs(amount / qty), total_amount=amount, total_amount_eur=amount,
        ))
    prices = [50.0, 55.0, 55.0, 55.0, 100.0, 110.0]
    pool_values = [500.0, 550.0, 0.0, 0.0, 400.0, 440.0]
    for day, price, pool_val in zip(days, prices, pool_values):
        db_session.add(AssetPrice(ticker=ticker, date=day, price=price, currency="EUR", source="test"))
        # The sale proceeds sit in cash, so the portfolio stays positive while the pool is empty.
        await add_daily(db_session, uid, pool_id, day, 1_000.0, off=pool_val, pool_val=pool_val)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    expected = [
        {"date": "2025-03-03", "index": 100.0},
        {"date": "2025-03-04", "index": 110.0},
        {"date": "2025-03-05", "index": 110.0},  # sold at 55: proceeds 550 / previous value 550
        {"date": "2025-09-01", "index": 110.0},  # bought again: no return on the entry day
        {"date": "2025-09-02", "index": 121.0},
    ]
    assert body["positions"]["Vested shares"] == expected
    assert body["pools"]["Asie"] == expected


async def test_twrr_position_in_usd_is_valued_at_each_days_rate(client, db_session):
    """
    Regression: a USD position was valued at today's rate on every day, while its trades carry
    their own day's rate, so a rate move read as a gain on each buy and a loss on each sale.
    Bought 10 at 100 USD when 1 USD = 0.90 EUR (900 EUR); the price stays at 100 USD but the
    dollar rises to 1.00 EUR: +11.1 % in EUR; sold in full at that value (1000 EUR).
    Today's rate (0.80) must not be used for those days.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)
    await _name_position(db_session, ticker, "US shares")
    await ensure_product(db_session, "USDEUR=X", instrument_type="Cash")
    days = [date(2025, 5, d) for d in (5, 6, 7)]
    trades = {days[0]: (-10.0, -1_000.0, -900.0), days[2]: (10.0, 1_000.0, 1_000.0)}
    for day, (qty, amount, amount_eur) in trades.items():
        db_session.add(Transaction(
            portfolio_id=uid, account_id=aid, date=day, type="Actif", ticker=ticker,
            currency="USD", exchange_rate=amount_eur / amount, quantity=qty, unit_price=100.0,
            unit_price_eur=abs(amount_eur / qty), total_amount=amount, total_amount_eur=amount_eur,
        ))
    for day, rate in zip(days, (0.90, 1.00, 1.00)):
        db_session.add(AssetPrice(ticker=ticker, date=day, price=100.0, currency="USD", source="test"))
        db_session.add(AssetPrice(ticker="USDEUR=X", date=day, price=rate, currency="EUR", source="test"))
        await add_daily(db_session, uid, pool_id, day, 1_000.0)
    db_session.add(AssetPrice(ticker="USDEUR=X", date=date(2025, 12, 1), price=0.80, currency="EUR", source="test"))
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert r.json()["positions"]["US shares"] == [
        {"date": "2025-05-05", "index": 100.0},
        {"date": "2025-05-06", "index": 111.11},
        {"date": "2025-05-07", "index": 111.11},  # sold at 1000 EUR: proceeds / previous value
    ]
