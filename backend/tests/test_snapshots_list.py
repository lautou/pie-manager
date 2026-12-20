# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for GET /api/snapshots/daily and for creating a monthly snapshot
(POST /api/snapshots/monthly).
"""

import pytest
from datetime import date

from tests.snapshots_setup import add_daily, snapshot_setup


# ---------------------------------------------------------------------------
# GET /api/snapshots/daily
# ---------------------------------------------------------------------------

async def test_list_daily_snapshots_basic(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2025, 3, 3), 9_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily", params={"portfolio_id": uid})
    assert r.status_code == 200
    (snap,) = r.json()
    assert (snap["date"], snap["total_eur"]) == ("2025-03-03", pytest.approx(9_000))


async def test_list_daily_snapshots_date_from(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2023, 12, 29), 7_000)
    await add_daily(db_session, uid, pool_id, date(2025, 4, 1), 9_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily",
                         params={"portfolio_id": uid, "date_from": "2025-01-01"})
    assert r.status_code == 200
    assert all(d["date"] >= "2025-01-01" for d in r.json())


async def test_list_daily_snapshots_date_to(client, db_session):
    uid, _, _, pool_id = await snapshot_setup(db_session)
    await add_daily(db_session, uid, pool_id, date(2024, 6, 1), 6_000)
    await add_daily(db_session, uid, pool_id, date(2025, 6, 1), 8_000)
    await db_session.flush()

    r = await client.get("/api/snapshots/daily",
                         params={"portfolio_id": uid, "date_to": "2024-12-31"})
    assert r.status_code == 200
    assert all(d["date"] <= "2024-12-31" for d in r.json())


async def test_list_daily_snapshots_both_filters(client, db_session):
    """
    Both date_from and date_to together filter correctly.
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


async def test_list_daily_snapshots_no_filters(client, db_session):
    """
    GET /api/snapshots/daily without date filters returns all rows for portfolio.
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
# POST /api/snapshots/monthly
# ---------------------------------------------------------------------------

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


async def test_create_monthly_snapshot_wrong_portfolio(client, db_session):
    """
    POST /api/snapshots/monthly with a portfolio_id that has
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
