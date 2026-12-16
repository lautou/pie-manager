# SPDX-License-Identifier: AGPL-3.0-or-later
"""IRR (XIRR) of the whole portfolio: what the investor's own money earned, timing included.

Flows are what crossed the portfolio's boundary each day (twrr_service.load_external_flows),
from the investor's side: a net deposit is money paid in (negative), a net withdrawal money
received (positive). The terminal value is the whole portfolio on the latest snapshot, pools
plus cash: the flows bring cash in, so the value they're measured against must count it too.
"""
from __future__ import annotations

import math
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import DailySnapshot
from app.services.cash_service import cash_eur_at
from app.services.twrr_service import load_external_flows


class TriUnavailable(LookupError):
    """Nothing to compute an IRR from (no deposit, or no snapshot)."""


def xirr(cash_flows: list[tuple[date, float]]) -> float:
    """Annual rate r with sum(cf / (1 + r)^years) = 0, by Newton-Raphson from 10%.
    Raises ValueError when it doesn't converge to a real number."""
    t0 = cash_flows[0][0]
    years = [((d - t0).days / 365.25, cf) for d, cf in cash_flows]

    def npv(r: float) -> float:
        return sum(cf / (1 + r) ** t for t, cf in years)

    def npv_deriv(r: float) -> float:
        return -sum(t * cf / (1 + r) ** (t + 1) for t, cf in years)

    r = 0.10
    for _ in range(1000):
        fp = npv_deriv(r)
        if abs(fp) < 1e-12:
            break
        r_new = r - npv(r) / fp
        if abs(r_new - r) < 1e-8:
            r = r_new
            break
        r = r_new
    if math.isnan(r) or math.isinf(r):  # pragma: no cover — Newton-Raphson raises ValueError/TypeError before producing NaN with fractional exponents
        raise ValueError("TRI incalculable")
    return r


async def compute_tri(db: AsyncSession, portfolio_id: int) -> dict:
    """The portfolio's IRR with its inputs. Raises TriUnavailable without a deposit or a
    snapshot."""
    flows = await load_external_flows(db, portfolio_id)
    # net deposit (flow > 0) → paid in → negative; net withdrawal → received → positive
    cash_flows = sorted((d, -amount) for d, amount in flows.items() if amount)
    if not cash_flows:
        raise TriUnavailable("No cash flows found for this portfolio")
    total_investi = sum(-cf for _, cf in cash_flows if cf < 0)
    total_retire = sum(cf for _, cf in cash_flows if cf > 0)

    snap = (await db.execute(
        select(DailySnapshot).where(DailySnapshot.portfolio_id == portfolio_id)
        .order_by(DailySnapshot.date.desc(), DailySnapshot.id.desc()).limit(1)
    )).scalar_one_or_none()
    if snap is None:
        raise TriUnavailable("No snapshot available")

    # A snapshot computed before cash_eur existed gets its cash now (not stored: the startup
    # backfill does that).
    cash = snap.cash_eur if snap.cash_eur is not None else await cash_eur_at(db, portfolio_id, snap.date)
    valeur_actuelle = float(snap.total_eur) + cash
    r = xirr([*cash_flows, (snap.date, valeur_actuelle)])

    return {
        "tri_pct": round(r * 100, 2),
        "tri_label": f"{r * 100:.2f} % / an",
        "total_investi": round(total_investi, 2),
        "total_retire": round(total_retire, 2),
        "valeur_actuelle": round(valeur_actuelle, 2),
        "nb_flux": len(cash_flows),
    }
