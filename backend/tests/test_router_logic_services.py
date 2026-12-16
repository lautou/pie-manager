# SPDX-License-Identifier: AGPL-3.0-or-later
"""Direct tests of the services behind the capital gains, tax, dashboard, rebalancing, import
commit and restore endpoints (the routers only map their output; their own tests cover the
HTTP side)."""
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.models import AssetPrice, Broker, Pool, PoolProduct, Portfolio, PortfolioAccount, Product, Transaction
from app.services.backup_service import MIN_DUMP_BYTES, restore_dump
from app.services.dashboard_summary_service import build_dashboard
from app.services.fiscal_service import compute_current_year_pv, get_loss_harvesting_candidates
from app.services.import_service import commit_import
from app.services.pv_service import build_capital_gains_report
from app.services.rebalancing_service import simulate_rebalancing


def _trade(pid, broker_id, ticker, qty, price, day):
    """qty < 0 buys, qty > 0 sells (the app's sign convention), in EUR."""
    return Transaction(
        portfolio_id=pid, account_id=broker_id, date=day, type="Actif", ticker=ticker,
        operation="Achat" if qty < 0 else "Vente", currency="EUR", exchange_rate=1.0,
        quantity=qty, unit_price=price, unit_price_eur=price,
        total_amount=-qty * price, total_amount_eur=-qty * price,
    )


async def _setup(db, *, is_cto=True):
    """A CTO broker holding 6 of an ETF bought 10 at 10 and partly sold (4 at 12 in 2025),
    now quoted at 8 (an unrealized loss), in one active pool."""
    s = f"rls-{id(db)}"
    portfolio = Portfolio(name=f"RLS-{s}")
    broker = Broker(name=f"B-{s}", currency="EUR", is_cto=is_cto)
    db.add_all([portfolio, broker])
    await db.flush()
    etf = f"ETF.{s}"
    db.add_all([
        PortfolioAccount(portfolio_id=portfolio.id, broker_id=broker.id),
        Product(ticker=etf, name="Some ETF", category="Actif", instrument_type="ETF", currency="EUR"),
    ])
    await db.flush()
    pool = Pool(portfolio_id=portfolio.id, name="Core", strategy="Offensive", target_pct=1.0)
    db.add(pool)
    await db.flush()
    db.add_all([
        PoolProduct(pool_id=pool.id, ticker=etf),
        AssetPrice(ticker=etf, date=date(2025, 6, 2), price=8.0, currency="EUR", source="manual"),
        _trade(portfolio.id, broker.id, etf, -10, 10.0, date(2025, 1, 10)),
        _trade(portfolio.id, broker.id, etf, 4, 12.0, date(2025, 3, 10)),
    ])
    await db.flush()
    return SimpleNamespace(pid=portfolio.id, broker=broker, etf=etf, pool=pool)


async def _empty_portfolio(db):
    portfolio = Portfolio(name=f"Empty-{id(db)}")
    db.add(portfolio)
    await db.flush()
    return portfolio.id


@pytest.mark.asyncio
async def test_capital_gains_report_values_open_positions_at_the_latest_price(db_session):
    s = await _setup(db_session)
    report = await build_capital_gains_report(db_session, s.pid)
    (row,) = report["tickers"]
    assert (row["qty_held"], row["cump"], row["cost_basis_eur"]) == (6, 10.0, 60.0)
    assert (row["current_value_eur"], row["unrealized_pv"], row["realized_pv_total"]) == (48.0, -12.0, 8.0)
    assert [e["qty_sold"] for e in row["events"]] == [4]
    assert (report["total_unrealized_pv"], report["total_realized_pv"], report["total_pv"]) == (-12.0, 8.0, -4.0)


@pytest.mark.asyncio
async def test_capital_gains_report_of_an_empty_portfolio(db_session):
    pid = await _empty_portfolio(db_session)
    assert await build_capital_gains_report(db_session, pid) == {
        "portfolio_id": pid, "tickers": [], "total_unrealized_pv": 0.0, "total_realized_pv": 0.0, "total_pv": 0.0,
    }


@pytest.mark.asyncio
async def test_current_year_pv_lists_the_year_sales_and_loss_candidates(db_session):
    s = await _setup(db_session)
    result = await compute_current_year_pv(db_session, s.pid, 2025)
    assert result["year"] == 2025
    assert [(d["date"], d["qty_sold"], d["realized_pv"]) for d in result["details"]] == [("2025-03-10", 4, 8.0)]
    assert result["net_realized_pv"] == 8.0
    (candidate,) = result["loss_harvesting_candidates"]
    assert (candidate["ticker"], candidate["unrealized_pv"], candidate["cump"]) == (s.etf, -12.0, 10.0)
    assert (candidate["price"], candidate["price_date"]) == (8.0, date(2025, 6, 2))

    other_year = await compute_current_year_pv(db_session, s.pid, 2024)
    assert (other_year["details"], other_year["net_realized_pv"]) == ([], 0.0)


@pytest.mark.asyncio
async def test_current_year_pv_without_a_cto_account_is_empty(db_session):
    s = await _setup(db_session, is_cto=False)
    assert await compute_current_year_pv(db_session, s.pid, 2025) == {
        "year": 2025, "net_realized_pv": 0.0, "details": [], "loss_harvesting_candidates": [],
    }


@pytest.mark.asyncio
async def test_loss_candidates_skip_forex_sold_out_and_unpriced_positions(db_session):
    def held(ticker, qty):
        return SimpleNamespace(ticker=ticker, product_name=ticker, qty_held=qty, cost_basis_eur=100.0)

    gains = {1: SimpleNamespace(tickers=[
        held("JPYEUR=X", 1000), held("SOLD.OUT", 0), held(f"NOPRICE.{id(db_session)}", 5),
    ])}
    assert await get_loss_harvesting_candidates(db_session, gains) == []


@pytest.mark.asyncio
async def test_dashboard_splits_pools_and_cash(db_session):
    s = await _setup(db_session)
    result = await build_dashboard(db_session, s.pid)
    assert (result["invested_eur"], result["offensive_eur"], result["defensive_eur"]) == (48.0, 48.0, 0)
    (pool,) = result["pools"]
    assert (pool["name"], pool["current_value_eur"], pool["current_pct"], pool["gap_pct"]) == ("Core", 48.0, 100.0, 0.0)
    assert result["last_updated"] is None


@pytest.mark.asyncio
async def test_dashboard_of_a_portfolio_without_pools(db_session):
    pid = await _empty_portfolio(db_session)
    result = await build_dashboard(db_session, pid)
    assert (result["total_eur"], result["pools"], result["cash_by_currency"]) == (0.0, [], [])


@pytest.mark.asyncio
async def test_rebalancing_simulation(db_session):
    s = await _setup(db_session)
    result = await simulate_rebalancing(db_session, s.pid, external_injection=100.0)
    assert (result["total_current"], result["external_injection"]) == (48.0, 100.0)
    assert [p["id"] for p in result["pools"]] == [s.pool.id]
    assert result["injection_blocking_pools"] == []


@pytest.mark.asyncio
async def test_rebalancing_simulation_without_pools_is_none(db_session):
    assert await simulate_rebalancing(db_session, await _empty_portfolio(db_session)) is None


@pytest.mark.asyncio
async def test_committing_no_row_creates_nothing(db_session):
    result = await commit_import(db_session, [], set())
    assert (result.created_ids, result.first_date, result.portfolio_id) == ([], None, None)


@pytest.mark.asyncio
async def test_committing_an_unknown_row_is_rejected(db_session):
    with pytest.raises(HTTPException) as exc:
        await commit_import(db_session, [], {7})
    assert exc.value.status_code == 422


@pytest.mark.parametrize("filename, size", [
    (None, MIN_DUMP_BYTES), ("backup.sql", MIN_DUMP_BYTES), ("backup.dump", MIN_DUMP_BYTES - 1),
])
def test_restore_rejects_a_wrong_or_tiny_file_before_touching_the_database(filename, size):
    with pytest.raises(HTTPException) as exc:
        restore_dump(filename, b"x" * size)
    assert exc.value.status_code == 400
