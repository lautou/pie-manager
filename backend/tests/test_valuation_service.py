# SPDX-License-Identifier: AGPL-3.0-or-later
"""compute_pool_values: the pool valuation shared by the dashboard, rebalancing and snapshots."""
from types import SimpleNamespace

import pytest

from app.services.valuation_service import compute_pool_values

POOL = SimpleNamespace(id=1)
TYPES = {"GOLD.T": "Or physique", "ETF.T": "ETF", "USD.T": "Action", "LIQUIDITE.EURO": "Cash"}


def _value(positions, prices, tickers=("GOLD.T", "ETF.T", "USD.T", "LIQUIDITE.EURO")):
    return compute_pool_values([POOL], {1: list(tickers)}, positions, prices, {"USDEUR=X": 0.9}, TYPES)[1]


def test_values_each_position_in_eur_and_skips_cash_and_unpriced_tickers():
    prices = {"ETF.T": (10.0, "EUR"), "USD.T": (100.0, "USD"), "LIQUIDITE.EURO": (1.0, "EUR")}
    positions = {"ETF.T": 3.0, "USD.T": 2.0, "LIQUIDITE.EURO": 500.0, "GOLD.T": 1.0}
    # 3 × 10 + 2 × 100 × 0.9; cash is tracked by the wallets, GOLD.T has no price
    assert _value(positions, prices) == pytest.approx(210.0)


def test_held_gold_counts_its_price_as_the_total_value():
    assert _value({"GOLD.T": 4.0}, {"GOLD.T": (25000.0, "EUR")}, tickers=["GOLD.T"]) == pytest.approx(25000.0)


@pytest.mark.parametrize("positions", [{"GOLD.T": 0.0}, {}])
def test_sold_out_gold_is_worth_nothing_despite_its_last_price(positions):
    assert _value(positions, {"GOLD.T": (25000.0, "EUR")}, tickers=["GOLD.T"]) == 0.0
