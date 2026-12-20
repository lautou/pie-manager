# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for GET /api/dashboard/tri endpoint (TRI / XIRR calculation)."""

import pytest
from datetime import date

from tests.factories import (
    add_broker_account, add_daily_snapshot, add_portfolio, ensure_product, make_transaction,
)
from tests.helpers import create_portfolio as async_create_portfolio

LIQ = "LIQUIDITE.EURO"


async def _tri_portfolio(
    db,
    name: str,
    deposits: list[tuple[date, float]],
    snapshot: tuple[date, float] | None = None,
) -> int:
    """A portfolio with one EUR account, `deposits` as LIQUIDITE.EURO rows (a negative amount
    is a withdrawal) and, when given, one fully offensive daily snapshot (date, total)."""
    portfolio = await add_portfolio(db, f"{name}-{id(db)}")
    account = await add_broker_account(db, portfolio.id, "Test")
    await ensure_product(db, LIQ, "Liquidity EUR", instrument_type="Cash")
    for day, amount in deposits:
        db.add(make_transaction(portfolio.id, account.id, LIQ, amount, 1.0, day))
    await db.flush()
    if snapshot is not None:
        snap_date, total = snapshot
        await add_daily_snapshot(db, portfolio.id, snap_date, total, offensive=total)
    return portfolio.id


async def _get_tri(client, uid: int):
    return await client.get("/api/dashboard/tri", params={"portfolio_id": uid})


async def test_tri_no_transactions_returns_404(client, db_session):
    uid = await async_create_portfolio(client, f"TRI-NoTx-{id(db_session)}")
    r = await _get_tri(client, uid)
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "tri.no_cash_flows"


async def test_tri_no_snapshot_returns_404(client, db_session):
    """Has a deposit but no DailySnapshot → 404 on the snapshot."""
    uid = await _tri_portfolio(db_session, "TRI-NoSnap", [(date(2025, 1, 1), 10_000.0)])
    r = await _get_tri(client, uid)
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "tri.no_snapshot"


async def test_tri_with_full_data(client, db_session):
    """One 10k deposit worth 11k 151 days later: 1.1^(365.25/151) - 1 = 25.93 %/year."""
    uid = await _tri_portfolio(db_session, "TRI-Full", [(date(2025, 1, 1), 10_000.0)],
                               (date(2025, 6, 1), 11_000.0))
    r = await _get_tri(client, uid)
    assert r.status_code == 200
    assert r.json() == {
        "tri_pct": pytest.approx(25.93),
        "total_investi": pytest.approx(10_000.0),
        "total_retire": pytest.approx(0.0),
        "valeur_actuelle": pytest.approx(11_000.0),
        "nb_flux": 1,
    }


async def test_tri_with_withdrawal(client, db_session):
    """A withdrawal (negative LIQUIDITE.EURO amount) is money received back: it counts in
    total_retire, and as a positive flow in the IRR."""
    uid = await _tri_portfolio(
        db_session, "TRI-Ret",
        [(date(2025, 1, 2), 10_000.0), (date(2025, 3, 3), -2_000.0)],
        (date(2025, 6, 2), 9_000.0),
    )
    r = await _get_tri(client, uid)
    assert r.status_code == 200
    data = r.json()
    assert data["total_retire"] == pytest.approx(2000.0)
    assert data["total_investi"] == pytest.approx(10000.0)
    assert data["nb_flux"] == 2  # 2 cash flow transactions (snapshot not counted)
    # -10k, +2k, then 9k: 11k back for 10k in five months
    assert data["tri_pct"] == pytest.approx(29.66)


async def test_tri_every_flow_on_the_snapshot_date_is_not_computable(client, db_session):
    """Every flow on the snapshot's own date: all time offsets are 0, no rate can discount
    them, so the endpoint answers 422 instead of a meaningless rate (it used to return
    Newton's 10 % starting guess)."""
    same_date = date(2025, 4, 7)  # Monday
    uid = await _tri_portfolio(db_session, "TRI-Deriv", [(same_date, 5000.0)], (same_date, 5500.0))
    r = await _get_tri(client, uid)
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "tri.not_computable"


async def test_tri_nothing_left_is_not_computable(client, db_session):
    """A deposit now worth nothing: the NPV stays negative at every rate above -100 %."""
    uid = await _tri_portfolio(db_session, "TRI-Zero", [(date(2025, 1, 6), 1000.0)],
                               (date(2025, 2, 5), 0.0))
    r = await _get_tri(client, uid)
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "tri.not_computable"


async def test_tri_heavy_loss_stays_above_minus_100_percent(client, db_session):
    """1000 down to 500 in 30 days: Newton from 10 % overshoots below -100 %, where (1 + r)^t
    turns complex (it used to raise TypeError, a 500). The rate is 0.5^(365.25/30) - 1."""
    uid = await _tri_portfolio(db_session, "TRI-Loss", [(date(2025, 1, 6), 1000.0)],
                               (date(2025, 2, 5), 500.0))
    r = await _get_tri(client, uid)
    assert r.status_code == 200
    assert r.json()["tri_pct"] == pytest.approx((0.5 ** (365.25 / 30) - 1) * 100, abs=0.01)


async def test_tri_positive_return(client, db_session):
    """Two deposits (5k, then 3k six months later), worth 8.8k after a year: 12.33 %/year."""
    uid = await _tri_portfolio(
        db_session, "TRI-Pos",
        [(date(2024, 1, 2), 5000.0), (date(2024, 7, 1), 3000.0)],
        (date(2025, 1, 2), 8800.0),
    )
    r = await _get_tri(client, uid)
    assert r.status_code == 200
    data = r.json()
    assert data["total_investi"] == pytest.approx(8000.0)
    assert data["valeur_actuelle"] == pytest.approx(8800.0)
    assert data["nb_flux"] == 2
    assert data["tri_pct"] == pytest.approx(12.33)


async def test_tri_converges_exactly(client, db_session):
    """10k worth 11k after 366 days (2024 is a leap year): 1.1^(365.25/366) - 1 = 9.98 %."""
    uid = await _tri_portfolio(db_session, "TRI-Conv", [(date(2024, 1, 2), 10_000.0)],
                               (date(2025, 1, 2), 11_000.0))
    r = await _get_tri(client, uid)
    assert r.status_code == 200
    assert r.json()["tri_pct"] == pytest.approx(9.98)
