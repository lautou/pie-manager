# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit tests of tri_service's rate search (xirr and its Newton/bisection helpers)."""
from datetime import date, timedelta

import pytest

from app.services.tri_service import _bisect, _evaluate, _newton, xirr

D0 = date(2025, 1, 6)


def _raise(exc):
    def f(_r):
        raise exc
    return f


@pytest.mark.parametrize("f", [
    _raise(OverflowError()), _raise(ZeroDivisionError()),
    lambda r: complex(1, 1), lambda r: float("inf"), lambda r: float("nan"),
])
def test_evaluate_rejects_anything_but_a_finite_real(f):
    assert _evaluate(f, 0.1) is None


def test_evaluate_returns_a_finite_value():
    assert _evaluate(lambda r: 2 * r, 0.25) == 0.5


def test_newton_converges_on_a_simple_root():
    assert _newton(lambda r: r - 0.05, lambda r: 1.0, 0.1) == pytest.approx(0.05)


@pytest.mark.parametrize("f, df", [
    (_raise(OverflowError()), lambda r: 1.0),   # NPV not computable
    (lambda r: 1.0, lambda r: 0.0),             # flat: no step to take
])
def test_newton_gives_up_without_a_usable_step(f, df):
    assert _newton(f, df, 0.1) is None


def test_newton_never_accepts_a_floor_halving_as_convergence():
    """A step always past -100 % only ever halves towards it: no root, no answer."""
    assert _newton(lambda r: 1.0, lambda r: 1e-300, 0.1) is None


def test_newton_steps_back_above_the_floor_then_converges():
    """From 0.1, the first step of f(r) = r + 0.9 with a tiny slope overshoots past -100 %;
    halving brings it back into range, where the root at -0.9 is found."""
    calls = []

    def df(r):
        calls.append(r)
        return 0.1 if len(calls) == 1 else 1.0

    assert _newton(lambda r: r + 0.9, df, 0.1) == pytest.approx(-0.9)
    assert calls[1] == pytest.approx(-0.45)


def test_newton_stops_after_its_iteration_budget():
    """A rate oscillating between two values never converges."""
    assert _newton(lambda r: r, lambda r: 0.5, 0.5) is None


def test_bisect_finds_a_bracketed_root():
    assert _bisect(lambda r: r - 3.0) == pytest.approx(3.0)


def test_bisect_skips_edges_it_cannot_evaluate():
    """An edge that overflows is left out; the root is still bracketed by the others."""
    def f(r):
        if r < -0.99:
            raise ZeroDivisionError
        return r - 0.2
    assert _bisect(f) == pytest.approx(0.2)


def test_bisect_without_a_sign_change_finds_nothing():
    assert _bisect(lambda r: 1.0) is None


def test_xirr_falls_back_to_bisection_when_newton_fails(monkeypatch):
    monkeypatch.setattr("app.services.tri_service._newton", lambda f, df, r: None)
    rate = xirr([(D0, -1000.0), (D0 + timedelta(days=365), 1100.0)])
    assert rate == pytest.approx(1.1 ** (365.25 / 365) - 1, abs=1e-9)


def test_xirr_heavy_loss_stays_real():
    rate = xirr([(D0, -1000.0), (D0 + timedelta(days=30), 500.0)])
    assert rate == pytest.approx(0.5 ** (365.25 / 30) - 1)


@pytest.mark.parametrize("flows", [
    [(D0, -5000.0), (D0, 5500.0)],                          # one date: rate-independent
    [(D0, -1000.0), (D0 + timedelta(days=30), 0.0)],        # nothing back
])
def test_xirr_raises_when_no_rate_exists(flows):
    with pytest.raises(ValueError):
        xirr(flows)
