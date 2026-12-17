# SPDX-License-Identifier: AGPL-3.0-or-later
"""The portfolio's cash in daily snapshots and the performance figures that read it: wallets
rolled back from their current balance (cash_service.wallet_balances_at), the startup backfill,
and IRR/TWRR/monthly performance measured on pools + cash."""
from datetime import date

import pytest

from app.models import AssetPrice, DailySnapshot, Transaction
from app.services.cash_service import cash_eur_at, wallet_balances_at
from app.services.snapshot_service import backfill_snapshot_cash, compute_daily_snapshot, compute_monthly_snapshot, portfolio_value
from app.services.tri_service import compute_tri
from app.services.twrr_service import compute_twrr_report, remap_flows
from tests.factories import add_broker_account, add_monthly_snapshot, add_portfolio, ensure_product

D = date(2026, 2, 1)


async def _portfolio(db, suffix, wallets, cash_currencies=None):
    portfolio = await add_portfolio(db, f"SnapCash-{suffix}")
    broker = await add_broker_account(db, portfolio.id, f"SnapCashBroker-{suffix}", wallets=wallets,
                                      cash_currencies=cash_currencies)
    for ticker, currency in (("LIQUIDITE.EURO", "EUR"), ("LIQUIDITE.USD", "USD"), ("FRAIS.COURTAGE.EUR", "EUR"),
                             ("JPYEUR=X", "EUR"), ("USDEUR=X", "EUR"), ("STKU", "USD")):
        is_fee = ticker.startswith("FRAIS")
        await ensure_product(db, ticker, category="Frais" if is_fee else "Actif", currency=currency,
                             instrument_type=None if is_fee else ("Action" if ticker == "STKU" else "Cash"))
    return portfolio.id, broker.id


def _tx(pid, bid, d, ticker, amount, amount_eur=None, *, cash, tx_type="Actif", currency="EUR", operation=None):
    amount_eur = amount if amount_eur is None else amount_eur
    return Transaction(
        portfolio_id=pid, account_id=bid, date=d, type=tx_type, ticker=ticker, currency=currency,
        exchange_rate=amount_eur / amount if amount else 1.0, quantity=1.0 if amount > 0 else -1.0,
        unit_price=abs(amount), unit_price_eur=abs(amount_eur), total_amount=amount,
        total_amount_eur=amount_eur, cash_currency=cash, operation=operation,
    )


async def _seed_movements(db, pid, bid):
    """Wallets today: EUR 1000, USD 500. Everything after D but the first row."""
    db.add_all([
        _tx(pid, bid, date(2026, 1, 10), "LIQUIDITE.EURO", 2000.0, cash="EUR"),           # before D: stays
        _tx(pid, bid, date(2026, 2, 10), "LIQUIDITE.USD", 300.0, 270.0, cash="USD", currency="USD"),
        _tx(pid, bid, date(2026, 2, 11), "FRAIS.COURTAGE.EUR", -5.0, cash="EUR", tx_type="Frais"),
        _tx(pid, bid, date(2026, 2, 12), "JPYEUR=X", -100.0, cash=None, currency="JPY"),  # forex: no cash
        _tx(pid, bid, date(2026, 2, 13), "LIQUIDITE.EURO", 100.0, cash=None),             # legacy: no recorded wallet
        _tx(pid, bid, date(2026, 2, 14), "STKU", -50.0, -45.0, cash=None, currency="USD", operation="Attribution"),
        _tx(pid, bid, date(2026, 2, 15), "STKU", 40.0, 36.0, cash="GBP", currency="USD"),  # no GBP wallet: never applied
    ])
    db.add_all([
        AssetPrice(ticker="USDEUR=X", date=date(2026, 1, 30), price=0.9, currency="EUR"),
        AssetPrice(ticker="USDEUR=X", date=date(2026, 2, 20), price=0.95, currency="EUR"),
    ])
    await db.flush()


@pytest.mark.asyncio
async def test_wallets_roll_back_from_today_by_what_each_movement_applied(db_session):
    pid, bid = await _portfolio(db_session, "rollback", {"EUR": 1000.0, "USD": 500.0}, ["USD"])
    await _seed_movements(db_session, pid, bid)

    # EUR: 1000 - (-5 fee) - 100 legacy deposit; USD: 500 - 300 deposit (native amount)
    assert await wallet_balances_at(db_session, pid, D) == {(bid, "EUR"): 905.0, (bid, "USD"): 200.0}
    # At the last movement's date nothing is rolled back
    assert await wallet_balances_at(db_session, pid, date(2026, 2, 15)) == {(bid, "EUR"): 1000.0, (bid, "USD"): 500.0}


@pytest.mark.asyncio
async def test_cash_eur_at_values_each_wallet_at_that_days_rate(db_session):
    pid, bid = await _portfolio(db_session, "rate", {"EUR": 1000.0, "USD": 500.0}, ["USD"])
    await _seed_movements(db_session, pid, bid)

    assert await cash_eur_at(db_session, pid, D) == pytest.approx(905.0 + 200.0 * 0.9)
    assert await cash_eur_at(db_session, pid, date(2026, 2, 28)) == pytest.approx(1000.0 + 500.0 * 0.95)


@pytest.mark.asyncio
async def test_daily_snapshot_stores_the_cash(db_session):
    pid, bid = await _portfolio(db_session, "snap", {"EUR": 1000.0, "USD": 500.0}, ["USD"])
    await _seed_movements(db_session, pid, bid)

    snapshot = await compute_daily_snapshot(db_session, pid, D)

    assert snapshot.total_eur == 0.0
    assert snapshot.cash_eur == pytest.approx(1085.0)
    assert portfolio_value(snapshot) == pytest.approx(1085.0)


def test_portfolio_value_counts_no_cash_until_it_is_computed():
    assert portfolio_value(DailySnapshot(total_eur=100.0, cash_eur=None)) == 100.0
    assert portfolio_value(DailySnapshot(total_eur=100.0, cash_eur=25.0)) == 125.0


@pytest.mark.asyncio
async def test_backfill_fills_only_snapshots_without_cash_and_is_idempotent(db_session):
    pid, bid = await _portfolio(db_session, "backfill", {"EUR": 1000.0, "USD": 500.0}, ["USD"])
    await _seed_movements(db_session, pid, bid)
    missing = DailySnapshot(portfolio_id=pid, date=D, total_eur=10.0, offensive_eur=0, defensive_eur=0)
    known = DailySnapshot(portfolio_id=pid, date=date(2026, 2, 2), total_eur=10.0, offensive_eur=0, defensive_eur=0, cash_eur=7.0)
    db_session.add_all([missing, known])
    await db_session.flush()

    assert await backfill_snapshot_cash(db_session) == 1
    assert missing.cash_eur == pytest.approx(1085.0)
    assert missing.total_eur == 10.0
    assert known.cash_eur == 7.0
    assert await backfill_snapshot_cash(db_session) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("stored_cash", [10_000.0, None])
async def test_irr_counts_idle_cash_in_the_terminal_value(db_session, stored_cash):
    """10k deposited a year ago and never invested is worth 10k: 0%, not -100%. A snapshot
    computed before cash_eur existed gets its cash on the fly."""
    pid, bid = await _portfolio(db_session, f"tri-{stored_cash}", {"EUR": 10_000.0})
    db_session.add(_tx(pid, bid, date(2025, 1, 1), "LIQUIDITE.EURO", 10_000.0, cash="EUR"))
    db_session.add(DailySnapshot(portfolio_id=pid, date=date(2026, 1, 1), total_eur=0.0,
                                 offensive_eur=0, defensive_eur=0, cash_eur=stored_cash))
    await db_session.flush()

    tri = await compute_tri(db_session, pid)

    assert tri["valeur_actuelle"] == 10_000.0
    assert tri["tri_pct"] == pytest.approx(0.0, abs=0.01)


@pytest.mark.asyncio
async def test_monthly_performance_measures_pools_plus_cash(db_session):
    """Pools 1000 + cash 500 at January's end; a 500 deposit kept in cash in February: no gain."""
    pid, bid = await _portfolio(db_session, "monthly", {"EUR": 1000.0})
    db_session.add(_tx(pid, bid, date(2026, 2, 10), "LIQUIDITE.EURO", 500.0, cash="EUR"))
    await add_monthly_snapshot(db_session, pid, date(2026, 1, 31), 1000.0)
    db_session.add_all([
        DailySnapshot(portfolio_id=pid, date=date(2026, 1, 31), total_eur=1000.0, offensive_eur=1000.0, defensive_eur=0, cash_eur=500.0),
        DailySnapshot(portfolio_id=pid, date=date(2026, 2, 28), total_eur=1000.0, offensive_eur=1000.0, defensive_eur=0, cash_eur=1000.0),
    ])
    await db_session.flush()

    monthly = await compute_monthly_snapshot(db_session, pid, date(2026, 2, 28))

    assert monthly.total_eur == 1000.0           # the row keeps the invested value
    assert monthly.contributions_eur == 500.0
    assert monthly.performance_pct == pytest.approx(0.0)


@pytest.mark.asyncio
async def test_monthly_performance_falls_back_on_the_previous_rows_value(db_session):
    """No daily snapshot on the previous month end: its stored (invested) value is the base."""
    pid, _ = await _portfolio(db_session, "monthly-fallback", {"EUR": 0.0})
    await add_monthly_snapshot(db_session, pid, date(2026, 1, 31), 1000.0)
    db_session.add(DailySnapshot(portfolio_id=pid, date=date(2026, 2, 28), total_eur=1100.0,
                                 offensive_eur=1100.0, defensive_eur=0, cash_eur=0.0))
    await db_session.flush()

    monthly = await compute_monthly_snapshot(db_session, pid, date(2026, 2, 28))

    assert monthly.performance_pct == pytest.approx(10.0)


def test_remap_flows_moves_each_flow_to_the_next_snapshot_date():
    dates = [date(2026, 3, 2), date(2026, 3, 6)]
    flows = {date(2026, 3, 1): 10.0, date(2026, 3, 2): 5.0, date(2026, 3, 4): 1.0, date(2026, 3, 9): 99.0}
    assert remap_flows(flows, dates) == {date(2026, 3, 2): 15.0, date(2026, 3, 6): 1.0}


@pytest.mark.asyncio
async def test_twrr_of_a_portfolio_holding_only_cash(db_session):
    """Nothing invested yet: the whole-portfolio index still runs on the cash, the pool and
    strategy series are empty."""
    pid, bid = await _portfolio(db_session, "cash-only", {"EUR": 110.0})
    db_session.add_all([
        DailySnapshot(portfolio_id=pid, date=date(2026, 3, 2), total_eur=0.0, offensive_eur=0, defensive_eur=0, cash_eur=100.0),
        DailySnapshot(portfolio_id=pid, date=date(2026, 3, 3), total_eur=0.0, offensive_eur=0, defensive_eur=0, cash_eur=110.0),
        _tx(pid, bid, date(2026, 3, 3), "LIQUIDITE.EURO", 10.0, cash="EUR"),
    ])
    await db_session.flush()

    report = await compute_twrr_report(db_session, pid)

    assert [p["index"] for p in report["total"]] == [100.0, 100.0]
    assert report["offensive"] == [] and report["pools"] == {} and report["positions"] == {}


@pytest.mark.asyncio
async def test_a_conversion_into_a_forex_position_is_not_a_flow(db_session):
    """EUR cash converted into a JPYEUR=X position (a LIQUIDITE.EURO withdrawal plus a forex buy)
    stays inside the portfolio: neither the TWRR nor the IRR reads it as money withdrawn."""
    pid, bid = await _portfolio(db_session, "conversion", {"EUR": 6_000.0})
    db_session.add_all([
        _tx(pid, bid, date(2025, 1, 2), "LIQUIDITE.EURO", 10_000.0, cash="EUR"),
        _tx(pid, bid, date(2025, 1, 3), "LIQUIDITE.EURO", -4_000.0, cash="EUR"),
        _tx(pid, bid, date(2025, 1, 3), "JPYEUR=X", 4_000.0, cash=None, currency="JPY"),
        DailySnapshot(portfolio_id=pid, date=date(2025, 1, 2), total_eur=0.0, offensive_eur=0, defensive_eur=0, cash_eur=10_000.0),
        DailySnapshot(portfolio_id=pid, date=date(2025, 1, 3), total_eur=4_000.0, offensive_eur=4_000.0, defensive_eur=0, cash_eur=6_000.0),
        DailySnapshot(portfolio_id=pid, date=date(2026, 1, 2), total_eur=4_000.0, offensive_eur=4_000.0, defensive_eur=0, cash_eur=6_000.0),
    ])
    await db_session.flush()

    report = await compute_twrr_report(db_session, pid)
    tri = await compute_tri(db_session, pid)

    assert [p["index"] for p in report["total"]] == [100.0, 100.0, 100.0]
    assert tri["tri_pct"] == pytest.approx(0.0, abs=0.01)
    assert (tri["total_investi"], tri["total_retire"], tri["nb_flux"]) == (10_000.0, 0.0, 1)


@pytest.mark.asyncio
async def test_a_forex_move_with_no_cash_side_is_a_flow(db_session):
    """A forex position sold with no LIQUIDITE row: the money left the value tracked here, so it
    is a withdrawal, not a loss."""
    pid, bid = await _portfolio(db_session, "forex-out", {"EUR": 0.0})
    db_session.add_all([
        _tx(pid, bid, date(2025, 1, 2), "JPYEUR=X", 4_000.0, cash=None, currency="JPY"),
        _tx(pid, bid, date(2025, 1, 3), "JPYEUR=X", -1_000.0, cash=None, currency="JPY"),
        DailySnapshot(portfolio_id=pid, date=date(2025, 1, 2), total_eur=4_000.0, offensive_eur=4_000.0, defensive_eur=0, cash_eur=0.0),
        DailySnapshot(portfolio_id=pid, date=date(2025, 1, 3), total_eur=3_000.0, offensive_eur=3_000.0, defensive_eur=0, cash_eur=0.0),
    ])
    await db_session.flush()

    report = await compute_twrr_report(db_session, pid)

    assert [p["index"] for p in report["total"]] == [100.0, 100.0]


@pytest.mark.asyncio
async def test_monthly_performance_ignores_a_conversion_into_a_forex_position(db_session):
    """Cash converted into a JPYEUR=X position during the month: no contribution, no gain.
    The monthly figures once summed the LIQUIDITE rows alone and read it as a 40% gain."""
    pid, bid = await _portfolio(db_session, "monthly-conversion", {"EUR": 6_000.0})
    db_session.add_all([
        _tx(pid, bid, date(2026, 2, 10), "LIQUIDITE.EURO", -4_000.0, cash="EUR"),
        _tx(pid, bid, date(2026, 2, 10), "JPYEUR=X", 4_000.0, cash=None, currency="JPY"),
        DailySnapshot(portfolio_id=pid, date=date(2026, 1, 31), total_eur=0.0, offensive_eur=0, defensive_eur=0, cash_eur=10_000.0),
        DailySnapshot(portfolio_id=pid, date=date(2026, 2, 28), total_eur=4_000.0, offensive_eur=4_000.0, defensive_eur=0, cash_eur=6_000.0),
    ])
    await add_monthly_snapshot(db_session, pid, date(2026, 1, 31), 0.0)
    await db_session.flush()

    monthly = await compute_monthly_snapshot(db_session, pid, date(2026, 2, 28))

    assert monthly.contributions_eur == 0.0
    assert monthly.performance_pct == pytest.approx(0.0)


@pytest.mark.asyncio
async def test_a_share_grant_is_a_contribution_not_a_gain(db_session):
    """Shares granted for 500 (an Attribution, recorded like a buy) came from outside: the
    TWRR, the IRR and the monthly figures count them as money paid in, not as a 50% gain."""
    pid, bid = await _portfolio(db_session, "grant", {"EUR": 1_000.0})
    db_session.add_all([
        _tx(pid, bid, date(2025, 1, 2), "LIQUIDITE.EURO", 1_000.0, cash="EUR"),
        _tx(pid, bid, date(2025, 1, 3), "STKU", -500.0, cash=None, operation="Attribution"),
        DailySnapshot(portfolio_id=pid, date=date(2025, 1, 2), total_eur=0.0, offensive_eur=0, defensive_eur=0, cash_eur=1_000.0),
        DailySnapshot(portfolio_id=pid, date=date(2025, 1, 3), total_eur=500.0, offensive_eur=500.0, defensive_eur=0, cash_eur=1_000.0),
        DailySnapshot(portfolio_id=pid, date=date(2026, 1, 2), total_eur=500.0, offensive_eur=500.0, defensive_eur=0, cash_eur=1_000.0),
    ])
    await add_monthly_snapshot(db_session, pid, date(2025, 1, 2), 0.0)
    await db_session.flush()

    report = await compute_twrr_report(db_session, pid)
    tri = await compute_tri(db_session, pid)
    monthly = await compute_monthly_snapshot(db_session, pid, date(2025, 1, 3))

    assert [p["index"] for p in report["total"]] == [100.0, 100.0, 100.0]
    assert tri["tri_pct"] == pytest.approx(0.0, abs=0.01)
    assert (tri["total_investi"], tri["nb_flux"]) == (1_500.0, 2)
    assert monthly.contributions_eur == 500.0
    assert monthly.performance_pct == pytest.approx(0.0)
