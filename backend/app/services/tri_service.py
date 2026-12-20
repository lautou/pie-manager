# SPDX-License-Identifier: AGPL-3.0-or-later
"""IRR (XIRR) of the whole portfolio: what the investor's own money earned, timing included.

Flows are what crossed the portfolio's boundary each day (flow_service.load_external_flows,
share grants included), from the investor's side: a net deposit is money paid in (negative), a
net withdrawal money received (positive). The terminal value is the whole portfolio on the latest snapshot, pools
plus cash: the flows bring cash in, so the value they're measured against must count it too.
"""
from __future__ import annotations

import math
from collections.abc import Callable
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models import DailySnapshot
from app.services.cash_service import cash_eur_at
from app.services.flow_service import load_external_flows


# Rates are searched above -100 %: below it (1 + r)^t turns complex for a fractional t.
_RATE_FLOOR = -1.0
_NEWTON_START = 0.10
_NEWTON_MAX_ITERATIONS = 100
_NEWTON_TOLERANCE = 1e-10
# Bracket edges tried, left to right, when Newton fails: the first adjacent pair whose NPVs
# have opposite signs is bisected.
_BRACKET_RATES = (-0.999999, -0.9999, -0.99, -0.9, -0.5, 0.0, 0.5, 1.0, 10.0, 100.0, 1e3, 1e4)
_BISECTION_ITERATIONS = 200


def _evaluate(f: Callable[[float], float], r: float) -> float | None:
    """f(r), or None when it overflows, divides by zero or isn't a finite real number."""
    try:
        value = f(r)
    except (OverflowError, ZeroDivisionError):
        return None
    if isinstance(value, complex) or not math.isfinite(value):
        return None
    return value


def _newton(f: Callable[[float], float], df: Callable[[float], float], r: float) -> float | None:
    """Newton-Raphson from r, kept above _RATE_FLOOR: a step past it goes halfway there
    instead, and only a full Newton step can end the search (halving alone would "converge"
    on the floor). None when it doesn't converge."""
    for _ in range(_NEWTON_MAX_ITERATIONS):
        value, slope = _evaluate(f, r), _evaluate(df, r)
        if value is None or not slope:
            return None
        r_new = r - value / slope
        if r_new <= _RATE_FLOOR:
            r = (r + _RATE_FLOOR) / 2
            continue
        if abs(r_new - r) < _NEWTON_TOLERANCE * (1 + abs(r)):
            return r_new
        r = r_new
    return None


def _bisect(f: Callable[[float], float]) -> float | None:
    """A root of f bracketed by two adjacent _BRACKET_RATES, or None when no pair brackets
    one."""
    edges = [(r, v) for r in _BRACKET_RATES if (v := _evaluate(f, r)) is not None]
    for (lo, f_lo), (hi, f_hi) in zip(edges, edges[1:]):
        if f_lo * f_hi > 0:
            continue
        for _ in range(_BISECTION_ITERATIONS):
            mid = (lo + hi) / 2
            f_mid = f(mid)
            if f_lo * f_mid <= 0:
                hi = mid
            else:
                lo, f_lo = mid, f_mid
        return (lo + hi) / 2
    return None


def xirr(cash_flows: list[tuple[date, float]]) -> float:
    """Annual rate r > -100 % with sum(cf / (1 + r)^years) = 0: Newton-Raphson from 10 %,
    then a bracketed bisection when Newton doesn't converge. Raises ValueError when no such
    rate exists (e.g. every flow on one date, or nothing left to measure)."""
    t0 = cash_flows[0][0]
    years = [((d - t0).days / 365.25, cf) for d, cf in cash_flows]

    def npv(r: float) -> float:
        return sum(cf / (1 + r) ** t for t, cf in years)

    def npv_deriv(r: float) -> float:
        return -sum(t * cf / (1 + r) ** (t + 1) for t, cf in years)

    r = _newton(npv, npv_deriv, _NEWTON_START)
    if r is None:
        r = _bisect(npv)
    if r is None:
        raise ValueError("no internal rate of return")
    return r


async def compute_tri(db: AsyncSession, portfolio_id: int) -> dict:
    """The portfolio's IRR with its inputs. Raises ApiError (404) without a deposit or a
    snapshot."""
    flows = await load_external_flows(db, portfolio_id)
    # net deposit (flow > 0) → paid in → negative; net withdrawal → received → positive
    cash_flows = sorted((d, -amount) for d, amount in flows.items() if amount)
    if not cash_flows:
        raise ApiError(404, "tri.no_cash_flows", "No cash flows found for this portfolio")
    total_investi = sum(-cf for _, cf in cash_flows if cf < 0)
    total_retire = sum(cf for _, cf in cash_flows if cf > 0)

    snap = (await db.execute(
        select(DailySnapshot).where(DailySnapshot.portfolio_id == portfolio_id)
        .order_by(DailySnapshot.date.desc(), DailySnapshot.id.desc()).limit(1)
    )).scalar_one_or_none()
    if snap is None:
        raise ApiError(404, "tri.no_snapshot", "No snapshot available")

    # A snapshot computed before cash_eur existed gets its cash now (not stored: the startup
    # backfill does that).
    cash = snap.cash_eur if snap.cash_eur is not None else await cash_eur_at(db, portfolio_id, snap.date)
    valeur_actuelle = float(snap.total_eur) + cash
    try:
        r = xirr([*cash_flows, (snap.date, valeur_actuelle)])
    except ValueError:
        raise ApiError(
            422, "tri.not_computable", "No rate of return matches these cash flows and the current value",
        ) from None

    return {
        "tri_pct": round(r * 100, 2),
        "total_investi": round(total_investi, 2),
        "total_retire": round(total_retire, 2),
        "valeur_actuelle": round(valeur_actuelle, 2),
        "nb_flux": len(cash_flows),
    }
