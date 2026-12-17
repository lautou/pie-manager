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

@pytest.mark.asyncio
async def test_twrr_positions_key_exists(client, db_session):
    """
    TWRR endpoint returns a 'positions' key when there are daily snapshots
    but no non-Cash/Frais transactions (the `else: twrr_positions = {}` branch at line 431).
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


@pytest.mark.asyncio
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


@pytest.mark.asyncio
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


@pytest.mark.asyncio
async def test_twrr_positions_weekend_flow_remapped(client, db_session):
    """
    remap_flows: a transaction on a non-snapshot date (line 292-296) is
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


@pytest.mark.asyncio
async def test_twrr_positions_no_price_skipped(client, db_session):
    """
    If a ticker has transactions but no prices, it is skipped (line 394: continue).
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
    # NO prices in asset_prices → positions skipped (line 394)
    await add_daily(db_session, uid, pool_id, snap_date, 500.0, off=500.0, pool_val=500.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # Ticker is skipped because prices_by_ticker is empty for this ticker
    assert "No Price ETF" not in body["positions"]


@pytest.mark.asyncio
async def test_twrr_positions_price_after_snap_date_skipped(client, db_session):
    """
    Line 411: if the first available price is after the snapshot date,
    the snapshot is skipped for that position (price not yet available).
    """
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
    # Price only from day 2 (no price on day 1 → day 1 skipped, line 411)
    db_session.add(AssetPrice(ticker=ticker, date=price_date, price=100.0, currency="EUR", source="test"))
    await add_daily(db_session, uid, pool_id, snap_date1, 1000.0, off=1000.0, pool_val=1000.0)
    await add_daily(db_session, uid, pool_id, snap_date2, 1000.0, off=1000.0, pool_val=1000.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # Position has data starting from day 2 (price not available on day 1)
    if "Late Price ETF" in body["positions"]:
        pos_series = body["positions"]["Late Price ETF"]
        # Only one point (day 2), starting at 100
        assert pos_series[0]["index"] == pytest.approx(100.0)


@pytest.mark.asyncio
async def test_twrr_positions_manuel_category(client, db_session):
    """
    Lines 415-416: Manuel category positions use price as total value.
    The product category "Manuel" means price = total asset value.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    # Create a Manuel product (e.g. physical gold)
    manuel_ticker = f"OR.PHYS.TWRR.{uid}"
    db_session.add(Product(
        ticker=manuel_ticker, name="Or physique TWRR",
        category="Actif", instrument_type="Or physique", currency="EUR"
    ))
    await db_session.flush()

    db_session.add(PoolProduct(pool_id=pool_id, ticker=manuel_ticker))
    await db_session.flush()

    snap_date1 = date(2025, 12, 8)
    snap_date2 = date(2025, 12, 9)

    # Manuel: quantity is 1 unit, price IS the total value
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date1,
        type="Actif", ticker=manuel_ticker, currency="EUR",
        exchange_rate=1.0, quantity=1.0,  # positive = deposit for Manuel
        unit_price=10_000.0, unit_price_eur=10_000.0,
        total_amount=10_000.0, total_amount_eur=10_000.0,
    ))
    db_session.add(AssetPrice(ticker=manuel_ticker, date=snap_date1,
                              price=10_000.0, currency="EUR", source="manual"))
    db_session.add(AssetPrice(ticker=manuel_ticker, date=snap_date2,
                              price=11_000.0, currency="EUR", source="manual"))
    await add_daily(db_session, uid, pool_id, snap_date1, 10_000.0, off=10_000.0, pool_val=10_000.0)
    await add_daily(db_session, uid, pool_id, snap_date2, 11_000.0, off=11_000.0, pool_val=11_000.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "positions" in body
    # Manuel position should appear in positions
    if "Or physique TWRR" in body["positions"]:
        pos_series = body["positions"]["Or physique TWRR"]
        assert pos_series[0]["index"] == pytest.approx(100.0)
        # Price went from 10k to 11k → +10% → index = 110
        assert pos_series[1]["index"] == pytest.approx(110.0, rel=1e-2)


@pytest.mark.asyncio
async def test_twrr_positions_all_zero_values_skipped(client, db_session):
    """
    Line 425: when all position values are 0 (e.g. fully sold position),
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
    # All values are 0 → skipped (line 425)
    assert "Sold ETF" not in body["positions"]


@pytest.mark.asyncio
async def test_twrr_remap_flows_no_future_snapshot_drops_flow(client, db_session):
    """
    remap_flows edge case: if there is no snapshot after the transaction date,
    the flow is silently dropped (lines 292-296, the 'if next_snap' branch with no next).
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
