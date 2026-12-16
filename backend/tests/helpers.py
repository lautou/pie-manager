# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Shared HTTP helper functions and DB setup helpers for integration tests.

HTTP helpers call real FastAPI endpoints via the injected test client so they
exercise the same code paths as production requests.

DB setup helpers insert model objects directly via the SQLAlchemy session.
"""
from contextlib import contextmanager
from datetime import date, timedelta
from datetime import date as _date
from unittest.mock import patch

import pytest

from app.core.errors import ApiError
from app.models.price import AssetPrice
from app.models.portfolio_account import PortfolioAccount
from app.models.account_cash_balance import AccountCashBalance
from app.models.macro_indicator import MacroSeriesPrice
from tests.factories import (
    add_broker_account, add_daily_snapshot, add_pool, add_portfolio, ensure_product, make_transaction,
)

def eur_wallet(balance: float) -> list[AccountCashBalance]:
    """cash_balances for a new PortfolioAccount holding `balance` in its EUR wallet."""
    return [AccountCashBalance(currency="EUR", balance=balance)]


async def wallet_balance(db, portfolio_id: int, broker_id: int, currency: str = "EUR") -> float:
    """Current balance of one account wallet, read fresh from the database (0 if the
    wallet has no row yet)."""
    w = await db.get(AccountCashBalance, (portfolio_id, broker_id, currency), populate_existing=True)
    return w.balance if w is not None else 0.0


async def eur_cash(db, pa: PortfolioAccount) -> float:
    """The EUR wallet balance of an account, read fresh from the database."""
    return await wallet_balance(db, pa.portfolio_id, pa.broker_id)


# ---------------------------------------------------------------------------
# Shared fixture/seed helpers for the country/sector-performance and equity-premium
# test suites (router + service files) — each hand-copied an identical FIXED_TODAY/
# _fixed_today fixture (differing only in which service module's `date` gets patched)
# and an identical seed helper before being collapsed here.
# ---------------------------------------------------------------------------

FIXED_TODAY = date(2026, 7, 19)
ANCHOR_TARGET = FIXED_TODAY - timedelta(days=365)


def make_fixed_today_fixture(module_path: str, fixed_today: date = FIXED_TODAY):
    """Factory for an autouse fixture that freezes `date.today()` as seen by one service
    module, without touching `date(...)` construction elsewhere. Each performance test file
    needs a different module patched, so this returns a fresh fixture function per call
    rather than being a single shared fixture."""
    @pytest.fixture(autouse=True)
    def _fixed_today():
        with patch(f"{module_path}.date") as mock_date:
            mock_date.today.return_value = fixed_today
            yield mock_date
    return _fixed_today


async def seed_series_points(db_session, series: str, points: list[tuple[date, float]]) -> None:
    """Seed a MacroSeriesPrice series via the real replace_series_prices — used by the
    country/sector-performance and equity-premium *service* tests."""
    from app.services.macro_series_price_service import replace_series_prices
    await replace_series_prices(db_session, series, points)
    await db_session.flush()


async def seed_series_dict(db_session, series: str, values: dict[date, float]) -> None:
    """Seed a MacroSeriesPrice series by inserting rows directly — used by the
    country/sector-performance and equity-premium *router* tests."""
    for d, value in values.items():
        db_session.add(MacroSeriesPrice(series=series, date=d, value=value))
    await db_session.flush()


async def create_portfolio(client, name: str) -> int:
    """POST /api/portfolios/ and return the new portfolio id."""
    r = await client.post("/api/portfolios/", json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def create_broker(
    client,
    portfolio_id: int,
    name: str = "Degiro",
    currency: str = "EUR",
) -> dict:
    """POST /api/brokers/ and return the full response dict."""
    r = await client.post("/api/brokers/", json={
        "name": name,
        "currency": currency,
        "portfolio_ids": [portfolio_id],
    })
    assert r.status_code == 201, r.text
    return r.json()


async def create_broker_id(
    client,
    portfolio_id: int,
    name: str = "Degiro",
    currency: str = "EUR",
) -> int:
    """POST /api/brokers/ and return only the new broker id."""
    return (await create_broker(client, portfolio_id, name, currency))["id"]


async def create_product(
    client,
    ticker: str,
    name: str | None = None,
    category: str = "Actif",
    currency: str = "EUR",
    instrument_type: str | None = None,
) -> None:
    """POST /api/products/ (201 or 409 if already exists)."""
    r = await client.post("/api/products/", json={
        "ticker": ticker,
        "name": name or ticker,
        "category": category,
        "currency": currency,
        "instrument_type": instrument_type,
    })
    assert r.status_code in (201, 409), r.text


async def create_pool(
    client,
    portfolio_id: int,
    name: str = "TestPool",
    strategy: str = "Offensive",
    target_pct: float = 0.25,
    is_active: bool = True,
) -> dict:
    """POST /api/pools/ and return the full response dict."""
    r = await client.post("/api/pools/", json={
        "portfolio_id": portfolio_id,
        "name": name,
        "strategy": strategy,
        "target_pct": target_pct,
        "is_active": is_active,
    })
    assert r.status_code == 201, r.text
    return r.json()


# ---------------------------------------------------------------------------
# DB-level setup helper for dashboard tests
# ---------------------------------------------------------------------------

async def full_dashboard_setup(db, suffix: str) -> dict:
    """
    Insert a minimal but complete portfolio for dashboard testing directly
    via the SQLAlchemy session (bypasses HTTP so it is faster and supports
    low-level assertions).

    Returns a dict with all created IDs/objects.
    """
    portfolio_id = (await add_portfolio(db, f"Dash-{suffix}")).id
    account = await add_broker_account(db, portfolio_id, wallets={"EUR": 1000.0})

    # LIQUIDITE.EURO may already exist from a previous test
    liq_ticker = "LIQUIDITE.EURO"
    await ensure_product(db, liq_ticker, "Cash EUR", instrument_type="Cash")

    ticker_off = f"OFF.{suffix}"
    ticker_def = f"DEF.{suffix}"
    await ensure_product(db, ticker_off, "Offensive ETF")
    await ensure_product(db, ticker_def, "Defensive ETF")

    pool_off = await add_pool(db, portfolio_id, "Offensive Pool", "Offensive", 0.5, tickers=[ticker_off])
    pool_def = await add_pool(db, portfolio_id, "Defensive Pool", "Defensive", 0.5, tickers=[ticker_def])

    tx_date = _date(2025, 1, 10)
    for ticker in (ticker_off, ticker_def):
        db.add(make_transaction(portfolio_id, account.id, ticker, -10.0, 100.0, tx_date))
    db.add(make_transaction(portfolio_id, account.id, liq_ticker, 1000.0, 1.0, _date(2025, 1, 5)))
    await db.flush()

    for ticker in (ticker_off, ticker_def):
        db.add(AssetPrice(ticker=ticker, date=tx_date,
                          price=110.0, currency="EUR", source="yfinance"))
    await db.flush()

    snap = await add_daily_snapshot(db, portfolio_id, tx_date, 3200.0, offensive=1100.0, defensive=1100.0)

    return {
        "portfolio_id": portfolio_id,
        "broker_id": account.id,
        "ticker_off": ticker_off,
        "ticker_def": ticker_def,
        "pool_off_id": pool_off.id,
        "pool_def_id": pool_def.id,
        "snap_id": snap.id,
    }


@contextmanager
def raises_api_error(code: str):
    """Expects the block to raise an ApiError carrying `code` (see app/core/errors.py)."""
    with pytest.raises(ApiError) as exc:
        yield exc
    assert exc.value.detail["code"] == code
