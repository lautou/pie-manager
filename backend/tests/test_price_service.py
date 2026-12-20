# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Unit tests for services/price_service.py.

Covers get_active_tickers, upsert_price, get_price_on_date and the per-date spot rates.
Tested directly with db_session (no HTTP layer).
"""

import pytest
from datetime import date

from app.models.price import AssetPrice
from tests.factories import ensure_product
from app.services.price_service import (
    get_active_tickers,
    upsert_price,
    get_price_on_date,
    held_quantity,
    r2,
    spot_rates_by_date,
    get_spot_rates_by_date,
)
from types import SimpleNamespace


# ---------------------------------------------------------------------------
# get_active_tickers
# ---------------------------------------------------------------------------

async def test_get_active_tickers_returns_actif(db_session):
    suffix = id(db_session)
    ticker = f"ACT.{suffix}"
    await ensure_product(db_session, ticker, category="Actif", currency="EUR")

    tickers = await get_active_tickers(db_session)
    assert (ticker, "EUR") in tickers


async def test_get_active_tickers_excludes_manuel(db_session):
    suffix = id(db_session)
    ticker = f"MAN.{suffix}"
    await ensure_product(db_session, ticker, category="Actif", instrument_type="Or physique")

    tickers = await get_active_tickers(db_session)
    ticker_names = [t[0] for t in tickers]
    assert ticker not in ticker_names


async def test_get_active_tickers_excludes_frais(db_session):
    suffix = id(db_session)
    ticker = f"FRA.{suffix}"
    await ensure_product(db_session, ticker, category="Frais")

    tickers = await get_active_tickers(db_session)
    ticker_names = [t[0] for t in tickers]
    assert ticker not in ticker_names


async def test_get_active_tickers_picks_primary_currency(db_session):
    """currency field is returned directly."""
    suffix = id(db_session)
    ticker = f"MULTI.{suffix}"
    await ensure_product(db_session, ticker, category="Actif", currency="USD")

    tickers = await get_active_tickers(db_session)
    found = [(t, c) for t, c in tickers if t == ticker]
    assert len(found) == 1
    assert found[0][1] == "USD"  # primary = first


async def test_get_active_tickers_includes_cash_category(db_session):
    """Cash category is NOT excluded (only Manuel and Frais are)."""
    suffix = id(db_session)
    ticker = f"CASH.{suffix}"
    await ensure_product(db_session, ticker, category="Actif", instrument_type="Cash", currency="EUR")

    tickers = await get_active_tickers(db_session)
    ticker_names = [t[0] for t in tickers]
    assert ticker in ticker_names


# ---------------------------------------------------------------------------
# upsert_price
# ---------------------------------------------------------------------------

async def test_upsert_price_inserts_new(db_session):
    suffix = id(db_session)
    ticker = f"UPS.{suffix}"
    await ensure_product(db_session, ticker)

    await upsert_price(db_session, ticker, date(2025, 1, 10), 100.0, "EUR")
    await db_session.flush()

    # Verify via get_price_on_date — now returns (price, currency)
    result = await get_price_on_date(db_session, ticker, date(2025, 1, 10))
    assert result is not None
    price, currency = result
    assert price == pytest.approx(100.0)
    assert currency == "EUR"


async def test_upsert_price_updates_existing(db_session):
    """Calling upsert_price twice for same (ticker, date) updates the price."""
    suffix = id(db_session)
    ticker = f"UPDUP.{suffix}"
    await ensure_product(db_session, ticker)

    await upsert_price(db_session, ticker, date(2025, 2, 15), 200.0, "EUR")
    await db_session.flush()

    await upsert_price(db_session, ticker, date(2025, 2, 15), 250.0, "EUR")
    await db_session.flush()

    result = await get_price_on_date(db_session, ticker, date(2025, 2, 15))
    assert result is not None
    price, _ = result
    assert price == pytest.approx(250.0)


async def test_upsert_price_with_custom_source(db_session):
    """Source is stored correctly."""
    suffix = id(db_session)
    ticker = f"SRC.{suffix}"
    await ensure_product(db_session, ticker)

    await upsert_price(db_session, ticker, date(2025, 3, 1), 50.0, "USD", source="manual")
    await db_session.flush()

    from sqlalchemy import select
    result = await db_session.execute(
        select(AssetPrice).where(AssetPrice.ticker == ticker)
    )
    row = result.scalar_one()
    assert row.source == "manual"
    assert row.currency == "USD"


# ---------------------------------------------------------------------------
# get_price_on_date
# ---------------------------------------------------------------------------

async def test_get_price_on_date_exact(db_session):
    suffix = id(db_session)
    ticker = f"GPD.{suffix}"
    await ensure_product(db_session, ticker)
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 5, 1),
                               price=300.0, currency="EUR", source="yfinance"))
    await db_session.flush()

    result = await get_price_on_date(db_session, ticker, date(2025, 5, 1))
    assert result is not None
    price, currency = result
    assert price == pytest.approx(300.0)
    assert currency == "EUR"


async def test_get_price_on_date_most_recent_before(db_session):
    """Returns the most recent price at or before on_date."""
    suffix = id(db_session)
    ticker = f"GPDMRB.{suffix}"
    await ensure_product(db_session, ticker)
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 4, 1),
                               price=100.0, currency="EUR"))
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 4, 10),
                               price=110.0, currency="EUR"))
    await db_session.flush()

    # Query for date between the two entries — should return the earlier one
    result = await get_price_on_date(db_session, ticker, date(2025, 4, 5))
    assert result is not None
    price, _ = result
    assert price == pytest.approx(100.0)


async def test_get_price_on_date_returns_latest_when_multiple(db_session):
    """Among multiple prices at or before on_date, returns the latest one."""
    suffix = id(db_session)
    ticker = f"GPDLAT.{suffix}"
    await ensure_product(db_session, ticker)
    for d, p in [(date(2025, 6, 1), 50.0), (date(2025, 6, 5), 60.0),
                 (date(2025, 6, 10), 70.0)]:
        db_session.add(AssetPrice(ticker=ticker, date=d, price=p,
                                   currency="EUR"))
    await db_session.flush()

    result = await get_price_on_date(db_session, ticker, date(2025, 6, 15))
    assert result is not None
    price, _ = result
    assert price == pytest.approx(70.0)


async def test_get_price_on_date_no_price_returns_none(db_session):
    suffix = id(db_session)
    ticker = f"GPDNONE.{suffix}"
    await ensure_product(db_session, ticker)

    result = await get_price_on_date(db_session, ticker, date(2025, 1, 1))
    assert result is None


async def test_get_price_on_date_future_date_excluded(db_session):
    """Prices after on_date should not be returned."""
    suffix = id(db_session)
    ticker = f"GPDFUT.{suffix}"
    await ensure_product(db_session, ticker)
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 12, 31),
                               price=999.0, currency="EUR"))
    await db_session.flush()

    result = await get_price_on_date(db_session, ticker, date(2025, 1, 1))
    assert result is None


# ---------------------------------------------------------------------------
# r2() — ROUND_HALF_UP regression (Python banker's rounding)
# ---------------------------------------------------------------------------

def test_r2_quantity_times_price_half_cent_rounds_up():
    """Regression: 321 × 12.625 = 4052.625 must round to 4052.63, not 4052.62.
    Python's round() uses banker's rounding → 4052.62 (rounds to even).
    r2() uses ROUND_HALF_UP → 4052.63 (financial standard)."""
    assert round(321 * 12.625, 2) == 4052.62
    assert r2(321 * 12.625) == 4052.63

def test_r2_half_up_always_rounds_away_from_zero():
    assert r2(0.125) == 0.13   # banker: 0.12 (rounds to even 2)
    assert r2(0.135) == 0.14
    assert r2(0.145) == 0.15   # banker: 0.14 (rounds to even 4)
    assert r2(20857.425) == 20857.43  # banker: 20857.42

@pytest.mark.parametrize("val, expected", [
    (3 * 20857.425, 62572.28),   # 62572.274999999994 as a float
    (0.1 + 0.2 + 0.005, 0.31),   # 0.30500000000000005, already above the half cent
    (-3 * 20857.425, -62572.28),  # half up means away from zero for a debit too
    (1.00499999, 1.0),            # a real value below the half cent keeps rounding down
])
def test_r2_rounds_a_float_product_by_its_intended_half_cent(val, expected):
    assert r2(val) == expected

def test_r2_normal_cases_unchanged():
    assert r2(4052.624) == 4052.62
    assert r2(4052.626) == 4052.63
    assert r2(0.0) == 0.0
    assert r2(100.0) == 100.0


@pytest.mark.parametrize("raw_qty, instrument_type, expected", [
    (-3.5, "ETF", 3.5),            # bought 3.5 units
    (2.0, "ETF", 0.0),             # oversold: nothing held
    (-1.6e-15, "Action", 0.0),     # float residue of a fully sold fractional position
    (1000.0, "Cash", 1000.0),      # forex position: positive means held
    (1.6e-15, "Cash", 0.0),
])
def test_held_quantity(raw_qty, instrument_type, expected):
    assert held_quantity(raw_qty, instrument_type) == expected


async def test_upsert_price_returns_stored_row(db_session):
    """upsert_price returns the stored row, updated in place on a conflict."""
    suffix = id(db_session)
    ticker = f"RET.{suffix}"
    await ensure_product(db_session, ticker)

    first = await upsert_price(db_session, ticker, date(2025, 4, 1), 10.0, "EUR")
    assert (first.ticker, first.price, first.source) == (ticker, 10.0, "yfinance")
    # `first` is still in the session's identity map: the returned row must carry the new values.
    second = await upsert_price(db_session, ticker, date(2025, 4, 1), 12.0, "EUR", source="manual")

    assert second.id == first.id
    assert (second.price, second.source) == (12.0, "manual")


# ---------------------------------------------------------------------------
# spot_rates_by_date / get_spot_rates_by_date
# ---------------------------------------------------------------------------

def _fx(ticker: str, day: date, price: float) -> SimpleNamespace:
    return SimpleNamespace(ticker=ticker, date=day, price=price)


def test_spot_rates_by_date_takes_each_dates_latest_rate():
    rows = [
        _fx("USDEUR=X", date(2025, 1, 6), 0.90),
        _fx("JPYEUR=X", date(2025, 1, 7), 0.0060),
        _fx("USDEUR=X", date(2025, 1, 8), 0.95),
    ]
    rates = spot_rates_by_date(rows, [date(2025, 1, 7), date(2025, 1, 8), date(2025, 1, 10)])
    assert rates == {
        date(2025, 1, 7): {"USDEUR=X": 0.90, "JPYEUR=X": 0.0060},
        date(2025, 1, 8): {"USDEUR=X": 0.95, "JPYEUR=X": 0.0060},
        date(2025, 1, 10): {"USDEUR=X": 0.95, "JPYEUR=X": 0.0060},
    }


def test_spot_rates_by_date_uses_the_earliest_rate_before_the_history_starts():
    rows = [_fx("USDEUR=X", date(2025, 1, 6), 0.90), _fx("USDEUR=X", date(2025, 1, 7), 0.92)]
    assert spot_rates_by_date(rows, [date(2024, 12, 31)]) == {date(2024, 12, 31): {"USDEUR=X": 0.90}}


def test_spot_rates_by_date_without_rates():
    assert spot_rates_by_date([], [date(2025, 1, 6)]) == {date(2025, 1, 6): {}}


async def test_get_spot_rates_by_date_reads_the_forex_rows(db_session):
    ticker = f"T{id(db_session) % 10_000}EUR=X"
    other = f"NOTFX.{id(db_session)}"
    await ensure_product(db_session, ticker, instrument_type="Cash")
    await ensure_product(db_session, other)
    for day, price in [(date(2025, 2, 3), 0.5), (date(2025, 2, 5), 0.6)]:
        db_session.add(AssetPrice(ticker=ticker, date=day, price=price, currency="EUR", source="test"))
    db_session.add(AssetPrice(ticker=other, date=date(2025, 2, 3), price=9.0,
                              currency="EUR", source="test"))
    await db_session.flush()

    rates = await get_spot_rates_by_date(db_session, [date(2025, 2, 4), date(2025, 2, 5)])
    assert [rates[d][ticker] for d in (date(2025, 2, 4), date(2025, 2, 5))] == [0.5, 0.6]
    assert all(not t.startswith("NOTFX.") for r in rates.values() for t in r)
