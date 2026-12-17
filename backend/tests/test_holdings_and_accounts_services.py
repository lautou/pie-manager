# SPDX-License-Identifier: AGPL-3.0-or-later
"""Direct tests of holdings_service and accounts_summary_service (the routers only map their
output to response schemas; see test_dashboard_holdings.py and test_accounts_summary.py)."""
from datetime import date
from types import SimpleNamespace

import pytest

from app.models import AssetPrice, Portfolio
from app.services.accounts_summary_service import build_accounts_summary
from app.services.holdings_service import get_ticker_to_pool_map, list_priced_holdings
from tests.factories import add_broker_account, add_pool, add_portfolio, ensure_product, make_transaction


def _buy(pid, broker_id, ticker, qty, day=date(2025, 1, 10)):
    return make_transaction(pid, broker_id, ticker, -qty, 10.0, day)


async def _setup(db):
    """One portfolio and USD-wallet EUR broker holding: a USD-priced ETF in an active pool
    (price raised after 2025-03-01), a product in an inactive pool with no price at all, and
    a product with no instrument type (bought only by the tests that need it)."""
    s = f"svc-{id(db)}"
    portfolio = await add_portfolio(db, f"Svc-{s}")
    broker = await add_broker_account(db, portfolio.id, f"B-{s}", wallets={"EUR": 50.0}, cash_currencies=["USD"])
    etf, unpriced, orphan, rate = f"ZETF.{s}", f"AUNPRICED.{s}", f"ORPHAN.{s}", "USDEUR=X"
    await ensure_product(db, etf, "Zulu ETF", currency="USD", instrument_type="ETF")
    await ensure_product(db, unpriced, "alpha unpriced", instrument_type="Action")
    await ensure_product(db, orphan, "orphan")
    await ensure_product(db, rate, "USD", instrument_type="Cash")
    active = await add_pool(db, portfolio.id, "Active", "Offensive", 0.5, tickers=[etf])
    await add_pool(db, portfolio.id, "Old", "Defensive", 0.5, is_active=False, tickers=[unpriced])
    db.add_all([
        AssetPrice(ticker=etf, date=date(2025, 2, 1), price=100.0, currency="USD", source="manual"),
        AssetPrice(ticker=etf, date=date(2025, 6, 1), price=120.0, currency="USD", source="yfinance"),
        AssetPrice(ticker=rate, date=date(2025, 1, 1), price=0.9, currency="EUR"),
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


# ── Pure steps of build_accounts_summary ────────────────────────────────────

def test_cash_balances_lists_every_declared_wallet():
    from app.services.accounts_summary_service import _cash_balances
    broker = SimpleNamespace(currency="EUR", cash_currencies=["USD"])
    rows = _cash_balances(broker, {"EUR": 10.0}, {"USDEUR=X": 0.5})
    assert rows == [
        {"currency": "EUR", "balance": 10.0, "balance_eur": 10.0},
        {"currency": "USD", "balance": 0.0, "balance_eur": 0.0},
    ]


def test_position_rows_skips_unheld_sorts_by_name_and_sums_values():
    from app.services.accounts_summary_service import _position_rows
    price = SimpleNamespace(price=2.0, currency="USD", date=date(2025, 1, 2), source="manual")
    rows, total = _position_rows(
        {"B": -3.0, "A": -1.0, "Z": 0.0},
        {"B": ("beta", "Actif", "ETF"), "Z": ("zero", "Actif", "ETF")},
        {"B": price},
        {"USDEUR=X": 0.5},
    )
    assert [r["ticker"] for r in rows] == ["A", "B"]
    assert rows[0] == {
        "ticker": "A", "product_name": "A", "category": None, "instrument_type": None,
        "quantity": 1.0, "last_price": 0.0, "last_price_date": None,
        "last_price_source": "unknown", "value_eur": 0.0, "currency": "EUR",
    }
    assert rows[1]["value_eur"] == 3.0
    assert total == 3.0


def test_account_entry_totals():
    from app.services.accounts_summary_service import _account_entry
    broker = SimpleNamespace(id=7, name="B", currency="EUR")
    cash = [{"currency": "EUR", "balance": 1.0, "balance_eur": 1.0}, {"currency": "USD", "balance": 2.0, "balance_eur": 1.0}]
    entry = _account_entry(broker, cash, [], 2.004)
    assert entry == {
        "id": 7, "name": "B", "currency": "EUR", "cash_balance_eur": 2.0,
        "cash_balances": cash, "positions": [], "positions_value_eur": 2.0, "total_eur": 4.0,
    }
