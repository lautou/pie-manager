# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for the /api/snapshots list endpoints (daily-with-pools, daily, monthly)
and for creating a monthly snapshot (POST /api/snapshots/monthly).
"""

import pytest
from datetime import date
from unittest.mock import MagicMock, patch

from app.models.pool import Pool
from app.models.snapshot import DailySnapshot, DailyPoolSnapshot
from tests.factories import add_monthly_snapshot
from tests.snapshots_setup import add_daily, snapshot_setup


# ---------------------------------------------------------------------------
# GET /api/snapshots/daily-with-pools
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_daily_with_pools_returns_pool_breakdown(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2024, 6, 3), 10_000, off=10_000, pool_val=10_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily-with-pools", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 1
    assert data[0]["total_eur"] == pytest.approx(10_000, rel=1e-2)
    assert len(data[0]["pools"]) == 1
    assert data[0]["pools"][0]["pool_name"] == "Asie"


@pytest.mark.asyncio
async def test_daily_with_pools_date_from_filter(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2024, 1, 2), 5_000, off=5_000, pool_val=5_000)
    await add_daily(db_session, uid, pool_id, date(2025, 6, 2), 8_000, off=8_000, pool_val=8_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily-with-pools",
                         params={"portfolio_id": uid, "date_from": "2025-01-01"})
    assert r.status_code == 200
    data = r.json()
    assert all(d["date"] >= "2025-01-01" for d in data)
    assert len(data) == 1


@pytest.mark.asyncio
async def test_daily_with_pools_deduplicates_pool_snapshots(client, db_session):
    """
    If two DailyPoolSnapshot rows exist for the same pool on the same day,
    only the first is kept (line 140: continue branch).
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    snap = DailySnapshot(portfolio_id=uid, date=date(2025, 7, 1), total_eur=12_000,
                         offensive_eur=12_000, defensive_eur=0)
    db_session.add(snap)
    await db_session.flush()
    db_session.add(DailyPoolSnapshot(daily_snapshot_id=snap.id, pool_id=pool_id, value_eur=12_000))
    db_session.add(DailyPoolSnapshot(daily_snapshot_id=snap.id, pool_id=pool_id, value_eur=9_000))
    await db_session.flush()

    r = await client.get("/api/snapshots/daily-with-pools", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 1
    assert len(data[0]["pools"]) == 1  # deduplicated: only one pool entry


@pytest.mark.asyncio
async def test_daily_with_pools_empty(client, db_session):
    uid, _, _, _ = await snapshot_setup(db_session)
    await db_session.flush()
    r = await client.get("/api/snapshots/daily-with-pools", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert r.json() == []


@pytest.mark.asyncio
async def test_daily_with_pools_date_from_no_results(client, db_session):
    """
    date_from filter produces empty result when all snaps are before date_from.
    Tests the `stmt = stmt.where(DailySnapshot.date >= date_from)` branch.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2023, 6, 1), 5_000, off=5_000, pool_val=5_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily-with-pools",
                         params={"portfolio_id": uid, "date_from": "2026-01-01"})
    assert r.status_code == 200
    assert r.json() == []


@pytest.mark.asyncio
async def test_daily_with_pools_inactive_pool_not_in_dict(client, db_session):
    """
    Lines 140-148: `if pool:` check — pool_snapshot for a pool that is inactive
    (not in the active pools dict from the query) should be skipped gracefully.
    An inactive pool exists in DB but is not fetched → pool lookup returns None.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)

    # Create an inactive pool (won't be in the pools dict from `where is_active == True`)
    inactive_pool = Pool(portfolio_id=uid, name="InactivePool", strategy="Offensive",
                         target_pct=0.0, is_active=False)
    db_session.add(inactive_pool)
    await db_session.flush()
    inactive_pool_id = inactive_pool.id

    snap = DailySnapshot(portfolio_id=uid, date=date(2025, 8, 4), total_eur=10_000,
                         offensive_eur=10_000, defensive_eur=0)
    db_session.add(snap)
    await db_session.flush()

    # Add snapshots for both active and inactive pools
    db_session.add(DailyPoolSnapshot(daily_snapshot_id=snap.id, pool_id=pool_id, value_eur=10_000))
    db_session.add(DailyPoolSnapshot(daily_snapshot_id=snap.id, pool_id=inactive_pool_id, value_eur=5_000))
    await db_session.flush()

    r = await client.get("/api/snapshots/daily-with-pools", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 1
    # Only the active pool should appear in pools list (inactive pool skipped: if pool: check)
    pool_ids = [pv["pool_id"] for pv in data[0]["pools"]]
    assert inactive_pool_id not in pool_ids
    assert pool_id in pool_ids


@pytest.mark.asyncio
async def test_daily_with_pools_multiple_dates_ordered(client, db_session):
    """
    Lines 125-127: results are sorted ascending by date after dedup.
    Multiple snapshots on different dates → returned in ascending order.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)

    await add_daily(db_session, uid, pool_id, date(2025, 9, 1), 9_000,
                     off=9_000, pool_val=9_000)
    await add_daily(db_session, uid, pool_id, date(2025, 9, 2), 10_000,
                     off=10_000, pool_val=10_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily-with-pools", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 2
    # Should be ascending by date
    assert data[0]["date"] < data[1]["date"]
    assert data[0]["total_eur"] == pytest.approx(9_000)


@pytest.mark.asyncio
async def test_daily_with_pools_dedup_keeps_higher_id_snapshot(client, db_session):
    """
    Branch 125->124: `if snap.date not in seen or snap.id > seen[snap.date].id`
    The FALSE branch fires when a date already has a higher-id entry and the new
    snapshot has a lower id — the new snapshot is skipped (branch 125->124).

    We return [snap_high, snap_low]: snap_high is stored first, then snap_low is
    encountered with the same date but lower id → condition is False → skip.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    snap_date = date(2025, 11, 10)

    # Build two mock DailySnapshot objects with same date, different ids
    snap_low = DailySnapshot(portfolio_id=uid, date=snap_date, total_eur=5_000,
                  offensive_eur=5_000, defensive_eur=0)
    snap_low.id = 1001
    snap_low.pool_snapshots = []

    snap_high = DailySnapshot(portfolio_id=uid, date=snap_date, total_eur=12_000,
                   offensive_eur=12_000, defensive_eur=0)
    snap_high.id = 1002
    snap_high.pool_snapshots = []

    # Return snap_high FIRST then snap_low: snap_high is stored, then snap_low is
    # skipped because 1001 < 1002 (False branch 125->124)
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = [snap_high, snap_low]

    mock_pools_result = MagicMock()
    mock_pools_result.scalars.return_value.all.return_value = []

    call_count = 0

    async def fake_execute(stmt, *args, **kwargs):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return mock_pools_result  # pools query
        return mock_result  # snapshots query

    with patch.object(db_session, "execute", side_effect=fake_execute):
        r = await client.get("/api/snapshots/daily-with-pools", params={"portfolio_id": uid})

    assert r.status_code == 200
    data = r.json()
    # Should have exactly one entry (deduped: snap_low skipped, snap_high kept)
    assert len(data) == 1
    # The higher-id snapshot's value (12000) must be used
    assert data[0]["total_eur"] == pytest.approx(12_000, rel=1e-2)


# ---------------------------------------------------------------------------
# GET /api/snapshots/daily
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_list_daily_snapshots_basic(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2025, 3, 3), 9_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily", params={"portfolio_id": uid})
    assert r.status_code == 200
    assert len(r.json()) >= 1


@pytest.mark.asyncio
async def test_list_daily_snapshots_date_from(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2023, 12, 29), 7_000)
    await add_daily(db_session, uid, pool_id, date(2025, 4, 1), 9_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily",
                         params={"portfolio_id": uid, "date_from": "2025-01-01"})
    assert r.status_code == 200
    assert all(d["date"] >= "2025-01-01" for d in r.json())


@pytest.mark.asyncio
async def test_list_daily_snapshots_date_to(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2024, 6, 1), 6_000)
    await add_daily(db_session, uid, pool_id, date(2025, 6, 1), 8_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily",
                         params={"portfolio_id": uid, "date_to": "2024-12-31"})
    assert r.status_code == 200
    assert all(d["date"] <= "2024-12-31" for d in r.json())


@pytest.mark.asyncio
async def test_list_daily_snapshots_both_filters(client, db_session):
    """
    Both date_from and date_to together filter correctly (lines 167-171).
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2024, 1, 2), 5_000)
    await add_daily(db_session, uid, pool_id, date(2024, 6, 3), 6_000)
    await add_daily(db_session, uid, pool_id, date(2025, 6, 2), 8_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily", params={
        "portfolio_id": uid,
        "date_from": "2024-01-01",
        "date_to": "2024-12-31",
    })
    assert r.status_code == 200
    data = r.json()
    assert all("2024-01-01" <= d["date"] <= "2024-12-31" for d in data)
    assert len(data) == 2


@pytest.mark.asyncio
async def test_list_daily_snapshots_no_filters(client, db_session):
    """
    GET /api/snapshots/daily without date filters returns all rows for portfolio (line 166).
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2023, 1, 2), 4_000)
    await add_daily(db_session, uid, pool_id, date(2024, 6, 3), 6_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 2
    # Ordered desc by date
    assert data[0]["date"] > data[1]["date"]


# ---------------------------------------------------------------------------
# GET /api/snapshots/monthly
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_list_monthly_snapshots(client, db_session):
    uid, _, _, _ = await snapshot_setup(db_session)
    await add_monthly_snapshot(db_session, uid, date(2025, 1, 31), 10_000, 100.0)
    await add_monthly_snapshot(db_session, uid, date(2025, 2, 28), 11_000, 110.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/monthly", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 2
    # Ordered newest first
    assert data[0]["date"] > data[1]["date"]
    assert any(abs(d["performance_index"] - 110.0) < 0.01 for d in data)


@pytest.mark.asyncio
async def test_list_monthly_snapshots_empty(client, db_session):
    uid, _, _, _ = await snapshot_setup(db_session)
    await db_session.flush()
    r = await client.get("/api/snapshots/monthly", params={"portfolio_id": uid})
    assert r.status_code == 200
    # fresh portfolio — no monthly snapshots yet for this specific portfolio_id
    user_snaps = [s for s in r.json() if s["portfolio_id"] == uid]
    assert user_snaps == []


@pytest.mark.asyncio
async def test_list_monthly_snapshots_ordered_desc(client, db_session):
    """
    Monthly snapshots returned newest first (line 183: order_by desc).
    Tests line 186 return path.
    """
    uid, _, _, _ = await snapshot_setup(db_session)
    await add_monthly_snapshot(db_session, uid, date(2024, 12, 31), 9_000, 95.0)
    await add_monthly_snapshot(db_session, uid, date(2025, 1, 31), 10_000, 100.0)
    await add_monthly_snapshot(db_session, uid, date(2025, 2, 28), 11_000, 110.0)
    await db_session.flush()

    r = await client.get("/api/snapshots/monthly", params={"portfolio_id": uid})
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 3
    # Newest first
    dates_order = [d["date"] for d in data]
    assert dates_order == sorted(dates_order, reverse=True)


# ---------------------------------------------------------------------------
# POST /api/snapshots/monthly
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_monthly_snapshot_via_api(client, db_session):
    """
    POST /api/snapshots/monthly creates and returns a monthly snapshot
    when a daily snapshot exists for the requested date.
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    snap_date = date(2025, 5, 31)
    await add_daily(db_session, uid, pool_id, snap_date, 12_000,
                     off=12_000, pool_val=12_000)
    await db_session.flush()

    r = await client.post("/api/snapshots/monthly",
                          json={"portfolio_id": uid, "date": snap_date.isoformat()})
    assert r.status_code == 201
    body = r.json()
    assert body["portfolio_id"] == uid
    assert body["date"] == snap_date.isoformat()
    assert body["total_eur"] == pytest.approx(12_000, rel=1e-2)
    assert body["performance_index"] == pytest.approx(100.0, abs=0.1)


@pytest.mark.asyncio
async def test_create_monthly_snapshot_no_daily_returns_422(client, db_session):
    """
    POST /api/snapshots/monthly returns 422 when no daily snapshot exists.
    compute_monthly_snapshot raises ValueError which becomes 422.
    """
    uid, _, _, _ = await snapshot_setup(db_session)
    await db_session.flush()

    r = await client.post("/api/snapshots/monthly",
                          json={"portfolio_id": uid, "date": "2025-06-30"})
    assert r.status_code == 422
    assert r.json()["detail"] == {
        "code": "snapshot.no_daily_snapshot",
        "message": "No daily snapshot for this portfolio on 2025-06-30",
        "params": {"date": "2025-06-30"},
    }


@pytest.mark.asyncio
async def test_create_monthly_snapshot_wrong_portfolio(client, db_session):
    """
    Lines 472-476: POST /api/snapshots/monthly with a portfolio_id that has
    a snapshot from a later date than provided date → 422 (compute raises ValueError).
    """
    uid, _, _, pool_id = await snapshot_setup(db_session)
    # Create a snapshot on a future date
    await add_daily(db_session, uid, pool_id, date(2025, 6, 30), 12_000,
                     off=12_000, pool_val=12_000)
    await db_session.flush()

    # Try to compute monthly snapshot for a date with no daily snapshot
    r = await client.post("/api/snapshots/monthly",
                          json={"portfolio_id": uid, "date": "2025-04-30"})
    # Should return 422 since no daily snapshot for 2025-04-30
    assert r.status_code == 422
