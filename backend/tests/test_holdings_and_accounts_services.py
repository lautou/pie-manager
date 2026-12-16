# SPDX-License-Identifier: AGPL-3.0-or-later
"""Direct tests of holdings_service and accounts_summary_service (the routers only map their
output to response schemas; see test_dashboard_holdings.py and test_accounts_router.py)."""
from datetime import date
from types import SimpleNamespace

import pytest

from app.models import AccountCashBalance, AssetPrice, Broker, Pool, PoolProduct, Portfolio, PortfolioAccount, Product, Transaction
from app.services.accounts_summary_service import build_accounts_summary
from app.services.holdings_service import get_ticker_to_pool_map, list_priced_holdings


def _buy(pid, broker_id, ticker, qty, day=date(2025, 1, 10)):
    return Transaction(
        portfolio_id=pid, account_id=broker_id, date=day, type="Actif", ticker=ticker,
        currency="EUR", exchange_rate=1.0, quantity=-qty, unit_price=10.0, unit_price_eur=10.0,
        total_amount=-10.0 * qty, total_amount_eur=-10.0 * qty,
    )


async def _setup(db):
    """One portfolio and USD-wallet EUR broker holding: a USD-priced ETF in an active pool
    (price raised after 2025-03-01), a product in an inactive pool with no price at all, and
    a product with no instrument type (bought only by the tests that need it)."""
    s = f"svc-{id(db)}"
    portfolio = Portfolio(name=f"Svc-{s}")
    broker = Broker(name=f"B-{s}", currency="EUR", cash_currencies=["USD"])
    db.add_all([portfolio, broker])
    await db.flush()
    db.add(PortfolioAccount(portfolio_id=portfolio.id, broker_id=broker.id))
    etf, unpriced, orphan, rate = f"ZETF.{s}", f"AUNPRICED.{s}", f"ORPHAN.{s}", "USDEUR=X"
    db.add_all([
        Product(ticker=etf, name="Zulu ETF", category="Actif", instrument_type="ETF", currency="USD"),
        Product(ticker=unpriced, name="alpha unpriced", category="Actif", instrument_type="Action", currency="EUR"),
        Product(ticker=orphan, name="orphan", category="Actif", currency="EUR"),
    ])
    if await db.get(Product, rate) is None:
        db.add(Product(ticker=rate, name="USD", category="Actif", instrument_type="Cash", currency="EUR"))
    await db.flush()
    active = Pool(portfolio_id=portfolio.id, name="Active", strategy="Offensive", target_pct=0.5)
    inactive = Pool(portfolio_id=portfolio.id, name="Old", strategy="Defensive", target_pct=0.5, is_active=False)
    db.add_all([active, inactive])
    await db.flush()
    db.add_all([
        PoolProduct(pool_id=active.id, ticker=etf),
        PoolProduct(pool_id=inactive.id, ticker=unpriced),
        AssetPrice(ticker=etf, date=date(2025, 2, 1), price=100.0, currency="USD", source="manual"),
        AssetPrice(ticker=etf, date=date(2025, 6, 1), price=120.0, currency="USD", source="yfinance"),
        AssetPrice(ticker=rate, date=date(2025, 1, 1), price=0.9, currency="EUR"),
        AccountCashBalance(portfolio_id=portfolio.id, broker_id=broker.id, currency="EUR", balance=50.0),
        _buy(portfolio.id, broker.id, etf, 2),
        _buy(portfolio.id, broker.id, unpriced, 3),
    ])
    await db.flush()
    return SimpleNamespace(pid=portfolio.id, broker=broker, etf=etf, unpriced=unpriced,
                           orphan=orphan, active=active)


@pytest.mark.asyncio
async def test_empty_portfolio_has_no_holdings_and_no_accounts(db_session):
    portfolio = Portfolio(name=f"Svc-empty-{id(db_session)}")
    db_session.add(portfolio)
    await db_session.flush()
    assert await list_priced_holdings(db_session, portfolio.id) == []
    assert await build_accounts_summary(db_session, portfolio.id) == []


@pytest.mark.asyncio
async def test_pool_map_ignores_inactive_pools(db_session):
    s = await _setup(db_session)
    pools = await get_ticker_to_pool_map(db_session, s.pid)
    assert pools == {s.etf: s.active}


@pytest.mark.asyncio
async def test_live_holdings_keep_unpriced_positions_sorted_by_name(db_session):
    s = await _setup(db_session)
    rows = await list_priced_holdings(db_session, s.pid)
    assert [r["ticker"] for r in rows] == [s.unpriced, s.etf]
    unpriced, etf = rows
    assert unpriced["value_eur"] == 0 and unpriced["last_price_source"] == "unknown"
    assert unpriced["pool_id"] is None and unpriced["currency"] == "EUR"
    assert etf["value_eur"] == pytest.approx(2 * 120.0 * 0.9)
    assert (etf["pool_id"], etf["pool_name"]) == (s.active.id, "Active")
    assert (etf["last_price"], etf["last_price_date"], etf["currency"]) == (120.0, date(2025, 6, 1), "USD")


@pytest.mark.asyncio
async def test_past_holdings_use_that_date_prices_and_drop_worthless_positions(db_session):
    s = await _setup(db_session)
    rows = await list_priced_holdings(db_session, s.pid, as_of=date(2025, 3, 1))
    assert [r["ticker"] for r in rows] == [s.etf]
    assert rows[0]["last_price"] == 100.0
    assert rows[0]["value_eur"] == pytest.approx(2 * 100.0 * 0.9)


@pytest.mark.asyncio
async def test_accounts_summary_values_wallets_and_positions(db_session):
    s = await _setup(db_session)
    db_session.add(_buy(s.pid, s.broker.id, s.orphan, 1))
    await db_session.flush()
    [summary] = await build_accounts_summary(db_session, s.pid)
    assert summary["cash_balances"] == [
        {"currency": "EUR", "balance": 50.0, "balance_eur": 50.0},
        {"currency": "USD", "balance": 0.0, "balance_eur": 0.0},
    ]
    assert [p["product_name"] for p in summary["positions"]] == ["alpha unpriced", "orphan", "Zulu ETF"]
    orphan = summary["positions"][1]
    assert (orphan["category"], orphan["instrument_type"]) == ("Actif", None)
    etf = summary["positions"][2]
    assert etf["value_eur"] == pytest.approx(216.0)
    assert summary["positions_value_eur"] == pytest.approx(216.0)
    assert summary["total_eur"] == pytest.approx(266.0)
    assert (summary["id"], summary["currency"]) == (s.broker.id, "EUR")


@pytest.mark.asyncio
async def test_accounts_summary_skips_sold_out_positions(db_session):
    s = await _setup(db_session)
    sell = _buy(s.pid, s.broker.id, s.unpriced, -3)
    db_session.add(sell)
    await db_session.flush()
    [summary] = await build_accounts_summary(db_session, s.pid)
    assert [p["ticker"] for p in summary["positions"]] == [s.etf]
