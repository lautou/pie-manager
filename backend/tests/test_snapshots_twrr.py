# SPDX-License-Identifier: AGPL-3.0-or-later
"""
GET /api/snapshots/twrr: the whole-portfolio, strategy and pool series (the positions
section is in test_snapshots_twrr_positions.py), plus compute_twrr itself.
"""

import pytest
from datetime import date
from unittest.mock import MagicMock, patch

from sqlalchemy import select

from app.models.product import Product
from app.models.pool import Pool, PoolProduct
from app.models.price import AssetPrice
from app.models.transaction import Transaction
from app.models.snapshot import DailySnapshot
from app.services.twrr_service import compute_twrr
from tests.snapshots_setup import add_daily, snapshot_setup


# ---------------------------------------------------------------------------
# GET /api/snapshots/twrr: total, strategy and pool series
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_twrr_endpoint_empty_portfolio(client, db_session):
    """No snapshots → returns empty lists."""
    uid, _, _, _ = await snapshot_setup(db_session)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == []
    assert body["offensive"] == []
    assert body["defensive"] == []
    assert body["pools"] == {}


@pytest.mark.asyncio
async def test_twrr_endpoint_basic_structure(client, db_session):
    """TWRR returns correct keys and base-100 start."""
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 1, 2), price=50.0,
                              currency="EUR", source="test"))
    await add_daily(db_session, uid, pool_id, date(2025, 1, 2), 10_000,
                     off=10_000, pool_val=10_000)
    await add_daily(db_session, uid, pool_id, date(2025, 1, 3), 11_000,
                     off=11_000, pool_val=11_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "total" in body
    assert "offensive" in body
    assert "defensive" in body
    assert "pools" in body
    assert "Asie" in body["pools"]

    # First point in each series must be 100
    assert body["total"][0]["index"] == pytest.approx(100.0)
    assert body["pools"]["Asie"][0]["index"] == pytest.approx(100.0)


@pytest.mark.asyncio
async def test_twrr_endpoint_gain_reflected(client, db_session):
    """10% portfolio gain → TWRR total goes from 100 to 110."""
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)
    # No external flows
    await add_daily(db_session, uid, pool_id, date(2025, 2, 3), 10_000,
                     off=10_000, pool_val=10_000)
    await add_daily(db_session, uid, pool_id, date(2025, 2, 4), 11_000,
                     off=11_000, pool_val=11_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    total = r.json()["total"]
    assert len(total) == 2
    assert total[0]["index"] == pytest.approx(100.0)
    assert total[1]["index"] == pytest.approx(110.0, rel=1e-3)


@pytest.mark.asyncio
async def test_twrr_endpoint_idle_deposit_is_neither_gain_nor_loss(client, db_session):
    """The total TWRR measures the whole portfolio, pools + cash, with deposits and withdrawals
    as its flows. A 5k deposit left in cash on day 2 raises the value by 5k and is a 5k inflow:
    the index stays at 100. Before, the value held pools only, so the same day read as flat
    while a later investment of that cash read as a gain."""
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    liq_ticker = "LIQUIDITE.EURO"
    existing = await db_session.execute(
        select(Product).where(Product.ticker == liq_ticker)
    )
    if not existing.scalar_one_or_none():
        db_session.add(Product(ticker=liq_ticker, name="Cash EUR",
                               category="Actif", instrument_type="Cash", currency="EUR"))
        await db_session.flush()

    await add_daily(db_session, uid, pool_id, date(2025, 3, 3), 10_000,
                     off=10_000, pool_val=10_000, cash=0.0)
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=date(2025, 3, 4),
        type="Actif", ticker=liq_ticker, currency="EUR",
        exchange_rate=1.0, quantity=5_000.0,
        unit_price=1.0, unit_price_eur=1.0,
        total_amount=5_000.0, total_amount_eur=5_000.0,
    ))
    await add_daily(db_session, uid, pool_id, date(2025, 3, 4), 10_000,
                     off=10_000, pool_val=10_000, cash=5_000.0)
    # Day 3: the cash is invested at no gain: pools 15k, cash 0
    await add_daily(db_session, uid, pool_id, date(2025, 3, 5), 15_000,
                     off=15_000, pool_val=15_000, cash=0.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    total = r.json()["total"]
    assert [p["index"] for p in total] == [100.0, 100.0, 100.0]


@pytest.mark.asyncio
async def test_twrr_endpoint_pool_flow_neutralised(client, db_session):
    """
    Buying a new position in the pool (inflow) should not inflate TWRR.
    Pool value includes the new position, flow neutralises it → index≈100.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    # Day 1: pool at 10k
    await add_daily(db_session, uid, pool_id, date(2025, 4, 1), 10_000,
                     off=10_000, pool_val=10_000)
    # Day 2: buy 2k of ticker → pool value 12k, inflow = +2k
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=date(2025, 4, 2),
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-40.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-2_000.0, total_amount_eur=-2_000.0,
    ))
    await add_daily(db_session, uid, pool_id, date(2025, 4, 2), 12_000,
                     off=12_000, pool_val=12_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    pool_twrr = r.json()["pools"]["Asie"]
    # inflow = 2000, denom = 10000+2000=12000, V_t=12000 → r=1.0 → index=100
    assert pool_twrr[1]["index"] == pytest.approx(100.0, abs=0.5)


@pytest.mark.asyncio
async def test_twrr_defensive_strategy_flow(client, db_session):
    """
    Transactions for a Defensive pool fill strat_flows_def (line 266).
    The defensive TWRR index starts at 100 and reflects pool performance.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)
    # Make the pool Defensive
    result = await db_session.execute(select(Pool).where(Pool.id == pool_id))
    pool_obj = result.scalar_one()
    pool_obj.strategy = "Defensive"
    await db_session.flush()

    await add_daily(db_session, uid, pool_id, date(2025, 8, 1), 10_000,
                     off=0, def_=10_000, pool_val=10_000)
    await add_daily(db_session, uid, pool_id, date(2025, 8, 4), 11_000,
                     off=0, def_=11_000, pool_val=11_000)
    # Add a transaction for this pool's ticker (defensive flow, line 266)
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=date(2025, 8, 4),
        type="Actif", ticker=ticker, currency="EUR",
        exchange_rate=1.0, quantity=-20.0,
        unit_price=50.0, unit_price_eur=50.0,
        total_amount=-1_000.0, total_amount_eur=-1_000.0,
    ))
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    assert "defensive" in body
    assert len(body["defensive"]) >= 1
    assert body["defensive"][0]["index"] == pytest.approx(100.0)


@pytest.mark.asyncio
async def test_twrr_multiple_daily_snapshots_consecutive_dates(client, db_session):
    """
    Lines 219-222: TWRR with snapshots on consecutive dates.
    Tests the main computation path with pool flows on different dates.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 9, 8), price=50.0,
                              currency="EUR", source="test"))

    snap_date1 = date(2025, 9, 8)
    snap_date2 = date(2025, 9, 9)

    await add_daily(db_session, uid, pool_id, snap_date1, 10_000,
                     off=10_000, pool_val=10_000)
    await add_daily(db_session, uid, pool_id, snap_date2, 11_000,
                     off=11_000, pool_val=11_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    # Total TWRR: 10k then 11k → 10% gain
    total = body["total"]
    assert len(total) == 2
    assert total[0]["index"] == pytest.approx(100.0)
    assert total[1]["index"] == pytest.approx(110.0, rel=0.01)


@pytest.mark.asyncio
async def test_twrr_cash_category_pool_product_sign(client, db_session):
    """
    Lines 265-278: Cash-category pool product → flow sign is positive (not negated).
    Cash tickers (JPYEUR=X): deposit = positive qty → positive inflow.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    # Create a Cash-category product for the pool
    cash_ticker = f"JPYEUR.{uid}"
    db_session.add(Product(ticker=cash_ticker, name="JPY Cash",
                            category="Actif", instrument_type="Cash", currency="JPY"))
    await db_session.flush()
    db_session.add(PoolProduct(pool_id=pool_id, ticker=cash_ticker))
    await db_session.flush()

    snap_date1 = date(2025, 10, 6)
    snap_date2 = date(2025, 10, 7)

    # Cash deposit (positive qty, positive total) = inflow to pool
    db_session.add(Transaction(
        portfolio_id=uid, account_id=aid, date=snap_date2,
        type="Actif", ticker=cash_ticker, currency="JPY",
        exchange_rate=0.006, quantity=100000.0,
        unit_price=1.0, unit_price_eur=0.006,
        total_amount=100000.0, total_amount_eur=600.0,
    ))
    db_session.add(AssetPrice(ticker=cash_ticker, date=snap_date1,
                               price=0.006, currency="EUR", source="test"))
    db_session.add(AssetPrice(ticker=cash_ticker, date=snap_date2,
                               price=0.006, currency="EUR", source="test"))

    await add_daily(db_session, uid, pool_id, snap_date1, 1_000, off=1_000, pool_val=1_000)
    await add_daily(db_session, uid, pool_id, snap_date2, 1_600, off=1_600, pool_val=1_600)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    # Cash inflow of 600 neutralised: V=1600, prev=1000, flow=600 → r=1600/1600=1.0 → index≈100
    pool_twrr = body["pools"].get(pool_id)
    if pool_twrr is None:
        # Pool may be keyed by name
        pool_twrr = body["pools"].get("Asie")
    assert pool_twrr is not None
    assert pool_twrr[1]["index"] == pytest.approx(100.0, abs=2.0)


@pytest.mark.asyncio
async def test_twrr_no_active_pools(client, db_session):
    """
    Lines 228-230: empty pools dict when portfolio has no active pools.
    TWRR runs total computation but pools dict is empty → twrr_pools = {}.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)

    # Deactivate the pool
    result = await db_session.execute(select(Pool).where(Pool.id == pool_id))
    pool_obj = result.scalar_one()
    pool_obj.is_active = False
    await db_session.flush()

    await add_daily(db_session, uid, pool_id, date(2025, 11, 3), 5_000,
                     off=5_000, pool_val=5_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    # No active pools → twrr_pools is empty
    assert body["pools"] == {}


@pytest.mark.asyncio
async def test_twrr_series_all_zero_pool_excluded(client, db_session):
    """
    Lines 339-344: pool value series filtered to only dates with positive value
    or dates where a future value > 0 exists. A pool with all-zero values → not included.
    """
    uid, aid, ticker, pool_id = await snapshot_setup(db_session)

    # Snapshots where pool value is always 0
    await add_daily(db_session, uid, pool_id, date(2025, 11, 4), 0.0, off=0.0, pool_val=0.0)
    await add_daily(db_session, uid, pool_id, date(2025, 11, 5), 0.0, off=0.0, pool_val=0.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    # Pool series is all zero → not included in twrr_pools (or empty series skipped)
    pool_name = "Asie"
    if pool_name in body["pools"]:
        # If included, the series should be empty
        assert len(body["pools"][pool_name]) == 0


@pytest.mark.asyncio
async def test_twrr_endpoint_dedup_keeps_higher_id_snapshot(client, db_session):
    """
    Branch 223->222: `if s.date not in seen_dates or s.id > seen_dates[s.date].id`
    The FALSE branch fires when a date already has a higher-id snapshot stored
    and the new snapshot has a lower id — it is skipped (branch 223->222).

    We return [snap1b, snap1a, snap2]: snap1b (id=2002) is stored first for snap_date1,
    then snap1a (id=2001) arrives with same date but lower id → False branch → skipped.
    snap2 (date2) arrives normally.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)

    snap_date1 = date(2025, 11, 17)
    snap_date2 = date(2025, 11, 18)

    snap1a = DailySnapshot(portfolio_id=uid, date=snap_date1, total_eur=5_000,
                offensive_eur=5_000, defensive_eur=0)
    snap1a.id = 2001  # lower id → should be skipped (False branch)

    snap1b = DailySnapshot(portfolio_id=uid, date=snap_date1, total_eur=10_000,
                offensive_eur=10_000, defensive_eur=0)
    snap1b.id = 2002  # higher id → stored first, then snap1a skipped

    snap2 = DailySnapshot(portfolio_id=uid, date=snap_date2, total_eur=11_000,
               offensive_eur=11_000, defensive_eur=0)
    snap2.id = 2003

    # Add a real snapshot to the DB so the pool fetching etc. works
    db_session.add(DailySnapshot(portfolio_id=uid, date=date(2025, 11, 19), total_eur=11_500,
                                 offensive_eur=11_500, defensive_eur=0))
    await db_session.flush()

    # Patch only the first query (snapshots) to return snap1b first, then snap1a
    original_execute = db_session.execute
    call_count = 0

    async def patched_execute(stmt, *args, **kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            # First call = snapshots query → snap1b first, then snap1a (lower id → skipped)
            mock_result = MagicMock()
            mock_result.scalars.return_value.all.return_value = [snap1b, snap1a, snap2]
            return mock_result
        return await original_execute(stmt, *args, **kwargs)

    with patch.object(db_session, "execute", side_effect=patched_execute):
        r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})

    assert r.status_code == 200
    body = r.json()
    total = body["total"]
    # After dedup: day1 uses snap1b (id=2002, total=10000), snap1a skipped, day2=snap2 (11000)
    # TWRR: 10000→11000 = 10%
    assert len(total) == 2
    assert total[0]["index"] == pytest.approx(100.0)
    assert total[1]["index"] == pytest.approx(110.0, rel=0.05)


@pytest.mark.asyncio
async def test_twrr_endpoint_pool_with_all_zero_values_excluded(client, db_session):
    """
    Branch 274->269: when `series` is empty for a pool (all pool_daily values are 0
    and no future value > 0 exists for any date), the pool is NOT added to twrr_pools.
    The `if series:` condition is False, so the pool is skipped and the loop
    continues to the next pool (274->269).

    We set up a pool that has active snapshots but pool_daily always 0 (no
    DailyPoolSnapshot rows). The pool_daily dict will have no entries for this
    pool_id, so series will be [(dt, 0.0), ...] and after filtering (all 0, no
    future > 0) it becomes [].
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)

    # Add snapshots for the portfolio but do NOT add DailyPoolSnapshot rows.
    # This means pool_daily.get(dt, {}).get(pool_id, 0.0) == 0 for all dates.
    db_session.add(DailySnapshot(portfolio_id=uid, date=date(2025, 12, 1), total_eur=10_000,
                                 offensive_eur=10_000, defensive_eur=0))
    db_session.add(DailySnapshot(portfolio_id=uid, date=date(2025, 12, 2), total_eur=11_000,
                                 offensive_eur=11_000, defensive_eur=0))
    await db_session.flush()
    # No DailyPoolSnapshot for this pool → all values 0 → series filtered to [] → skipped

    r = await client.get("/api/snapshots/twrr", params={"portfolio_id": uid})
    assert r.status_code == 200
    body = r.json()
    # Pool "Asie" has all-zero values → not in twrr_pools
    assert "Asie" not in body["pools"]


# ---------------------------------------------------------------------------
# compute_twrr (pure function)
# ---------------------------------------------------------------------------

def test_compute_twrr_empty_series():
    """Empty value series → empty result list."""
    result = compute_twrr([], {})
    assert result == []


def test_compute_twrr_single_point():
    """Single data point → returns one entry at index 100."""
    result = compute_twrr([(date(2025, 1, 2), 10_000.0)], {})
    assert len(result) == 1
    assert result[0]["index"] == pytest.approx(100.0)


def test_compute_twrr_first_value_zero_skipped():
    """If first value is 0, it's skipped until positive value (line 35-37)."""
    series = [
        (date(2025, 1, 2), 0.0),
        (date(2025, 1, 3), 10_000.0),
        (date(2025, 1, 6), 11_000.0),
    ]
    result = compute_twrr(series, {})
    assert len(result) == 2
    assert result[0]["date"] == "2025-01-03"
    assert result[0]["index"] == pytest.approx(100.0)
    assert result[1]["index"] == pytest.approx(110.0, rel=1e-3)


def test_compute_twrr_with_flow():
    """TWRR with a flow on the second date neutralises the inflow."""
    series = [
        (date(2025, 2, 3), 10_000.0),
        (date(2025, 2, 4), 12_000.0),  # 2k inflow + value unchanged
    ]
    flows = {date(2025, 2, 4): 2_000.0}
    result = compute_twrr(series, flows)
    assert len(result) == 2
    assert result[0]["index"] == pytest.approx(100.0)
    # V=12000, prev=10000, flow=2000 → r = 12000 / 12000 = 1.0 → index = 100
    assert result[1]["index"] == pytest.approx(100.0)


def test_compute_twrr_negative_denom_skipped():
    """If denom (prev_v + f) <= 0, index is appended unchanged (line 42)."""
    series = [
        (date(2025, 3, 3), 10_000.0),
        (date(2025, 3, 4), 5_000.0),   # negative flow > prev_v
    ]
    # Flow of -15000 makes denom = 10000 + (-15000) = -5000 ≤ 0
    flows = {date(2025, 3, 4): -15_000.0}
    result = compute_twrr(series, flows)
    assert len(result) == 2
    # Denom ≤ 0 → index unchanged (stays at 100)
    assert result[1]["index"] == pytest.approx(100.0)


def test_compute_twrr_prev_v_none_zero_value_skipped():
    """prev_v is None initially; if v <= 0, it stays None (line 34-37)."""
    series = [
        (date(2025, 4, 1), 0.0),   # v <= 0, skipped
        (date(2025, 4, 2), 0.0),   # still 0, still skipped
        (date(2025, 4, 3), 5_000.0),  # first positive → index = 100
    ]
    result = compute_twrr(series, {})
    assert len(result) == 1
    assert result[0]["date"] == "2025-04-03"
    assert result[0]["index"] == pytest.approx(100.0)
