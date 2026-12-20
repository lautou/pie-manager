# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for GET /api/dashboard/ — main dashboard endpoint."""

import pytest
from datetime import date

from app.models.price import AssetPrice

from tests.factories import add_broker_account, add_pool, add_portfolio, ensure_product, make_transaction
from tests.helpers import create_portfolio as async_create_portfolio, full_dashboard_setup as _full_setup

LIQ = "LIQUIDITE.EURO"


async def _get_dashboard(client, uid: int) -> dict:
    r = await client.get("/api/dashboard/", params={"portfolio_id": uid})
    assert r.status_code == 200
    return r.json()


async def _deposit(db, uid: int, account_id: int, amount: float, day: date = date(2025, 1, 1)) -> None:
    """A LIQUIDITE.EURO deposit row (its amount moves no wallet here: wallets are set directly)."""
    await ensure_product(db, LIQ, "Cash EUR", instrument_type="Cash")
    db.add(make_transaction(uid, account_id, LIQ, amount, 1.0, day))
    await db.flush()


# ---------------------------------------------------------------------------
# GET /api/dashboard/?portfolio_id=N
# ---------------------------------------------------------------------------

async def test_dashboard_no_pools_returns_empty(client, db_session):
    uid = await (async_create_portfolio(client, f"Dash-NoPools-{id(db_session)}"))
    data = await _get_dashboard(client, uid)
    assert data["total_eur"] == 0.0
    assert data["pools"] == []
    assert data["liquidity_eur"] == 0.0
    assert data["last_updated"] is None


async def test_dashboard_without_pools_still_counts_the_cash(client, db_session):
    """No pool yet, but cash in a wallet: it is the whole portfolio (it used to show 0)."""
    portfolio = await add_portfolio(db_session, f"Dash-CashOnly-{id(db_session)}")
    await add_broker_account(db_session, portfolio.id, "CashOnly", wallets={"EUR": 250.0})
    data = await _get_dashboard(client, portfolio.id)
    assert data["pools"] == []
    assert data["invested_eur"] == 0.0
    assert data["liquidity_eur"] == pytest.approx(250.0)
    assert data["total_eur"] == pytest.approx(250.0)
    assert [c["currency"] for c in data["cash_by_currency"]] == ["EUR"]


async def test_dashboard_with_pools_and_prices(client, db_session):
    setup = await _full_setup(db_session, str(id(db_session)))
    data = await _get_dashboard(client, setup["portfolio_id"])
    assert len(data["pools"]) == 2
    # 10 units × 110 EUR = 1100 each, + 1000 liquidity = 3200 total
    assert data["total_eur"] == pytest.approx(3200.0, abs=1.0)
    assert data["liquidity_eur"] == pytest.approx(1000.0)


async def test_dashboard_pool_current_pct(client, db_session):
    setup = await _full_setup(db_session, f"pct-{id(db_session)}")
    data = await _get_dashboard(client, setup["portfolio_id"])
    # Each pool holds 1100 of the 2200 invested (the 1000 cash is left out of the
    # denominator, which would otherwise give 34.38 %), against a 50 % target
    assert {p["name"]: (p["current_pct"], p["gap_pct"]) for p in data["pools"]} == {
        "Offensive Pool": (50.0, 0.0),
        "Defensive Pool": (50.0, 0.0),
    }


async def test_dashboard_last_updated_from_snapshot(client, db_session):
    setup = await _full_setup(db_session, f"lastup-{id(db_session)}")
    data = await _get_dashboard(client, setup["portfolio_id"])
    assert data["last_updated"] == "2025-01-10"


async def test_dashboard_no_snapshot_last_updated_none(client, db_session):
    """If no DailySnapshot exists, last_updated should be null."""
    suffix = f"nosnap-{id(db_session)}"
    uid = (await add_portfolio(db_session, f"DashNoSnap-{suffix}")).id
    ticker = f"NS.{suffix}"
    await ensure_product(db_session, ticker, "ETF")
    await add_pool(db_session, uid, "Pool", target_pct=1.0, tickers=[ticker])

    data = await _get_dashboard(client, uid)
    assert data["last_updated"] is None


async def test_dashboard_offensive_defensive_split(client, db_session):
    setup = await _full_setup(db_session, f"offdef-{id(db_session)}")
    data = await _get_dashboard(client, setup["portfolio_id"])
    assert data["offensive_eur"] == pytest.approx(1100.0, abs=1.0)
    assert data["defensive_eur"] == pytest.approx(1100.0, abs=1.0)


async def test_dashboard_gold_pool(client, db_session):
    """Or physique: price IS the position's total value (not per unit)."""
    suffix = f"manuel-{id(db_session)}"
    uid = (await add_portfolio(db_session, f"DashManuel-{suffix}")).id
    account = await add_broker_account(db_session, uid, "Perso")
    ticker = f"OR.{suffix}"
    await ensure_product(db_session, ticker, "Or", instrument_type="Or physique")
    await add_pool(db_session, uid, "Or Pool", "Defensive", 1.0, tickers=[ticker])

    # A held position (a buy of 2 units): a sold-out one is worth nothing
    db_session.add(make_transaction(uid, account.id, ticker, -2.0, 2500.0, date(2025, 1, 2)))
    # For Or physique, price = total value
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 1, 15),
                              price=5000.0, currency="EUR", source="manual"))
    await db_session.flush()

    data = await _get_dashboard(client, uid)
    # 5000, not 2 units x 5000
    assert data["total_eur"] == pytest.approx(5000.0, abs=1.0)


async def test_dashboard_pools_with_no_products_uses_empty_prices(client, db_session):
    """An active pool with no product: no ticker to price, the pool is worth 0 and the
    dashboard shows only the liquidity."""
    uid = (await add_portfolio(db_session, f"DashNoProd-noprod-{id(db_session)}")).id
    account = await add_broker_account(db_session, uid, "Test", wallets={"EUR": 500.0})
    await _deposit(db_session, uid, account.id, 500.0)
    await add_pool(db_session, uid, "EmptyPool", target_pct=1.0)

    data = await _get_dashboard(client, uid)
    assert len(data["pools"]) == 1
    assert data["pools"][0]["current_value_eur"] == pytest.approx(0.0)
    assert data["liquidity_eur"] == pytest.approx(500.0)


async def test_dashboard_liquidite_euro_in_pool_is_skipped(client, db_session):
    """LIQUIDITE.EURO assigned to a pool adds nothing to the pool's value: liquidity is
    tracked separately."""
    uid = (await add_portfolio(db_session, f"DashLiq-liqpool-{id(db_session)}")).id
    account = await add_broker_account(db_session, uid, "Test", wallets={"EUR": 1000.0})
    await _deposit(db_session, uid, account.id, 1000.0)
    await add_pool(db_session, uid, "LiqPool", target_pct=1.0, tickers=[LIQ])

    data = await _get_dashboard(client, uid)
    assert data["pools"][0]["current_value_eur"] == pytest.approx(0.0)
    assert data["liquidity_eur"] == pytest.approx(1000.0)


async def test_dashboard_non_eur_ticker_with_spot_rate(client, db_session):
    """A USD-priced position is valued in EUR at the USDEUR=X spot rate."""
    suffix = f"fxpool-{id(db_session)}"
    uid = (await add_portfolio(db_session, f"DashFX-{suffix}")).id
    account = await add_broker_account(db_session, uid, "IBKR", "USD")
    ticker = f"AAPL.FX.{suffix}"
    await ensure_product(db_session, ticker, "Apple", currency="USD")
    await add_pool(db_session, uid, "US Stocks", target_pct=1.0, tickers=[ticker])

    # Buy 5 shares
    db_session.add(make_transaction(uid, account.id, ticker, -5.0, 200.0, date(2025, 3, 3),
                                    currency="USD", exchange_rate=0.92))
    fx_ticker = "USDEUR=X"
    await ensure_product(db_session, fx_ticker, "USD/EUR", instrument_type="Cash")
    db_session.add(AssetPrice(ticker=ticker, date=date(2025, 3, 3),
                              price=200.0, currency="USD", source="yfinance"))
    db_session.add(AssetPrice(ticker=fx_ticker, date=date(2025, 3, 3),
                              price=0.92, currency="EUR", source="yfinance"))
    await db_session.flush()

    data = await _get_dashboard(client, uid)
    assert len(data["pools"]) == 1
    # 5 units × 200 USD × 0.92 EUR/USD = 920 EUR
    assert data["pools"][0]["current_value_eur"] == pytest.approx(920.0, rel=0.01)


async def test_dashboard_total_zero_gives_zero_current_pct(client, db_session):
    """A pool whose only product has no price is worth 0: nothing is invested, so its
    current_pct is 0 rather than a division by zero."""
    suffix = f"zero-total-{id(db_session)}"
    uid = (await add_portfolio(db_session, f"DashZero-{suffix}")).id
    account = await add_broker_account(db_session, uid, "Test")
    ticker = f"NOPRICE3.{suffix}"
    await ensure_product(db_session, ticker, "Unpriced")
    await add_pool(db_session, uid, "Pool", target_pct=1.0, tickers=[ticker])
    db_session.add(make_transaction(uid, account.id, ticker, -10.0, 100.0, date(2025, 4, 1)))
    await db_session.flush()

    data = await _get_dashboard(client, uid)
    assert data["total_eur"] == pytest.approx(0.0)
    assert data["pools"][0]["current_pct"] == pytest.approx(0.0)


async def test_liquidity_uses_account_cash_balance_not_liquidite_transactions(client, db_session):
    """
    Regression: the old get_liquidity_eur() summed LIQUIDITE.EURO transactions,
    returning all historical deposits instead of the real current cash balance.

    liquidity_eur must be the sum of the accounts' cash wallets (the Comptes page's
    source), not the sum of LIQUIDITE.EURO transactions.
    """
    uid = (await add_portfolio(db_session, f"LiqFix-{id(db_session)}")).id
    acc1 = await add_broker_account(db_session, uid, "IBKR", wallets={"EUR": 500.00})
    await add_broker_account(db_session, uid, "Degiro", wallets={"EUR": 47.49})
    # A pool so the dashboard endpoint doesn't return early
    await add_pool(db_session, uid, "Asie", target_pct=1.0)
    # LIQUIDITE.EURO deposits with a much larger sum (the old bug)
    await _deposit(db_session, uid, acc1.id, 100_000.0, date(2024, 1, 1))

    data = await _get_dashboard(client, uid)
    # The EUR cash wallet total (547.49), NOT the LIQUIDITE.EURO sum (100 000)
    assert data["liquidity_eur"] == pytest.approx(547.49, abs=0.01)
