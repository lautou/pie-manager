# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Integration tests for the fiscal carry-forward router.

Covers CRUD operations and the unique constraint (portfolio + year).
"""
import pytest
from tests.helpers import create_portfolio, create_product


# ── Helpers ───────────────────────────────────────────────────────────────────

async def _create_entry(client, portfolio_id: int, tax_year: int, amount_eur: float) -> dict:
    r = await client.post("/api/fiscal/carry-forward/", json={
        "portfolio_id": portfolio_id,
        "tax_year": tax_year,
        "amount_eur": amount_eur,
    })
    assert r.status_code == 201, r.text
    return r.json()


# ── Tests ─────────────────────────────────────────────────────────────────────

async def test_create_carry_forward(client):
    """POST creates a new carry-forward entry and returns it."""
    pid = await create_portfolio(client, "Fiscal-Create")
    data = await _create_entry(client, pid, 2022, -5000.0)

    assert data["portfolio_id"] == pid
    assert data["tax_year"] == 2022
    assert data["amount_eur"] == -5000.0
    assert "id" in data


async def test_list_carry_forwards(client):
    """GET returns all entries for a portfolio, ordered by tax_year DESC."""
    pid = await create_portfolio(client, "Fiscal-List")
    await _create_entry(client, pid, 2020, -1000.0)
    await _create_entry(client, pid, 2022, -3000.0)
    await _create_entry(client, pid, 2021, -2000.0)

    r = await client.get("/api/fiscal/carry-forward/", params={"portfolio_id": pid})
    assert r.status_code == 200, r.text
    items = r.json()
    assert len(items) == 3
    # Ordered by tax_year DESC
    assert items[0]["tax_year"] == 2022
    assert items[1]["tax_year"] == 2021
    assert items[2]["tax_year"] == 2020


async def test_update_carry_forward(client):
    """PUT updates the amount_eur of an existing entry."""
    pid = await create_portfolio(client, "Fiscal-Update")
    entry = await _create_entry(client, pid, 2023, -8000.0)
    entry_id = entry["id"]

    r = await client.put(f"/api/fiscal/carry-forward/{entry_id}", json={"amount_eur": -9500.0})
    assert r.status_code == 200, r.text
    updated = r.json()
    assert updated["id"] == entry_id
    assert updated["amount_eur"] == -9500.0
    assert updated["tax_year"] == 2023


async def test_delete_carry_forward(client):
    """DELETE removes the entry and subsequent GET returns empty list."""
    pid = await create_portfolio(client, "Fiscal-Delete")
    entry = await _create_entry(client, pid, 2019, -4500.0)
    entry_id = entry["id"]

    r = await client.delete(f"/api/fiscal/carry-forward/{entry_id}")
    assert r.status_code == 204, r.text

    r = await client.get("/api/fiscal/carry-forward/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json() == []


async def test_unique_constraint_same_year(client):
    """POST with the same portfolio_id + tax_year twice returns 400."""
    pid = await create_portfolio(client, "Fiscal-Unique")
    await _create_entry(client, pid, 2021, -2000.0)

    r = await client.post("/api/fiscal/carry-forward/", json={
        "portfolio_id": pid,
        "tax_year": 2021,
        "amount_eur": -3000.0,
    })
    assert r.status_code == 400, r.text
    assert (r.json()["detail"]["code"], r.json()["detail"]["params"]) == ("fiscal.entry_exists", {"tax_year": 2021})


async def test_update_nonexistent_returns_404(client):
    """PUT on a non-existent id returns 404."""
    r = await client.put("/api/fiscal/carry-forward/999999", json={"amount_eur": -100.0})
    assert r.status_code == 404


async def test_delete_nonexistent_returns_404(client):
    """DELETE on a non-existent id returns 404."""
    r = await client.delete("/api/fiscal/carry-forward/999999")
    assert r.status_code == 404


async def test_list_empty_for_new_portfolio(client):
    """GET for a portfolio with no entries returns empty list."""
    pid = await create_portfolio(client, "Fiscal-Empty")
    r = await client.get("/api/fiscal/carry-forward/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json() == []


async def test_entries_isolated_per_portfolio(client):
    """Entries from portfolio A are not visible when querying portfolio B."""
    pid_a = await create_portfolio(client, "Fiscal-IsoA")
    pid_b = await create_portfolio(client, "Fiscal-IsoB")

    await _create_entry(client, pid_a, 2020, -5000.0)
    await _create_entry(client, pid_a, 2021, -3000.0)

    r = await client.get("/api/fiscal/carry-forward/", params={"portfolio_id": pid_b})
    assert r.status_code == 200
    assert r.json() == []


async def test_same_year_different_portfolios_allowed(client):
    """Two portfolios can both have an entry for the same tax_year (no conflict)."""
    pid_a = await create_portfolio(client, "Fiscal-SameYearA")
    pid_b = await create_portfolio(client, "Fiscal-SameYearB")

    await _create_entry(client, pid_a, 2022, -1000.0)
    data_b = await _create_entry(client, pid_b, 2022, -2000.0)

    assert data_b["portfolio_id"] == pid_b
    assert data_b["tax_year"] == 2022


# ── current-year PV endpoint ──────────────────────────────────────────────────

async def test_current_year_pv_no_cto_accounts(client):
    """Portfolio with no CTO accounts returns net_realized_pv=0."""
    pid = await create_portfolio(client, "Fiscal-PV-NoCTO")
    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    body = r.json()
    assert body["net_realized_pv"] == 0.0
    assert body["details"] == []
    assert body["loss_harvesting_candidates"] == []


async def test_current_year_pv_default_year(client):
    """Endpoint returns current year when no year param is supplied."""
    from datetime import date
    pid = await create_portfolio(client, "Fiscal-PV-YearDefault")
    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["year"] == date.today().year


async def test_current_year_pv_explicit_year(client):
    """Explicit year param is reflected in the response."""
    pid = await create_portfolio(client, "Fiscal-PV-Year2024")
    r = await client.get("/api/fiscal/current-year-pv/",
                         params={"portfolio_id": pid, "year": 2024})
    assert r.status_code == 200
    assert r.json()["year"] == 2024


async def test_current_year_pv_with_cto_account_and_transactions(client, db_session):
    """Full path: CTO account + sell transaction → realized PV returned."""
    from sqlalchemy import text
    from tests.helpers import create_broker, create_product

    pid = await create_portfolio(client, "Fiscal-PV-Full")

    # Create account then explicitly set is_cto=True (migration only sets existing accounts)
    acc = await create_broker(client, pid, name="Degiro")
    acc_id = acc["id"]
    await db_session.execute(
        text("UPDATE brokers SET is_cto = TRUE WHERE id = :id"), {"id": acc_id}
    )

    # Create a product
    await create_product(client, "TST.DE", name="Test ETF", category="Actif")

    from datetime import date
    current_year = date.today().year

    # Create a buy transaction (negative quantity = buy)
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid,
        "account_id": acc_id,
        "date": "2024-01-15",
        "type": "Actif",
        "ticker": "TST.DE",
        "currency": "EUR",
        "exchange_rate": 1.0,
        "quantity": -10,
        "unit_price": 100.0,
        "unit_price_eur": 100.0,
        "total_amount": -1000.0,
        "total_amount_eur": -1000.0,
    })
    assert r.status_code == 201, r.text

    # Create a sell transaction (positive quantity = sell) in current year
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid,
        "account_id": acc_id,
        "date": f"{current_year}-03-01",
        "type": "Actif",
        "ticker": "TST.DE",
        "currency": "EUR",
        "exchange_rate": 1.0,
        "quantity": 5,
        "unit_price": 120.0,
        "unit_price_eur": 120.0,
        "total_amount": 600.0,
        "total_amount_eur": 600.0,
    })
    assert r.status_code == 201, r.text

    # Check current-year PV
    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    body = r.json()
    assert body["year"] == current_year
    # TST.DE: buy 10@100, sell 5@120 → CUMP=100, realized PV = 5*(120-100) = 100
    assert body["net_realized_pv"] == pytest.approx(100.0, abs=1.0)
    (sale,) = body["details"]
    assert sale["sell_price"] == pytest.approx(120.0)
    assert sale["sell_currency"] == "EUR"
    assert sale["sell_price_eur"] == pytest.approx(120.0)

    # Calling with a different year (e.g. 2030) covers the FALSE branch of the
    # year filter (ev_year != year_str → 174->172) — no sell events for 2030
    r2 = await client.get("/api/fiscal/current-year-pv/",
                          params={"portfolio_id": pid, "year": 2030})
    assert r2.status_code == 200
    assert r2.json()["net_realized_pv"] == 0.0
    assert r2.json()["details"] == []


async def test_current_year_pv_detail_reports_foreign_sale_price(client, db_session):
    """A USD sale reports its execution price in USD and in EUR at the broker's own
    contractual rate (the transaction's unit_price_eur), not a market spot rate."""
    from datetime import date
    pid = await create_portfolio(client, "Fiscal-Sale-Usd")
    acc_id = await _make_cto_account(client, db_session, pid, "IBKR")
    await create_product(client, "SALE.US", name="US Stock", category="Actif", currency="USD")

    def tx(day: str, qty: float, price: float, rate: float) -> dict:
        return {
            "portfolio_id": pid, "account_id": acc_id, "date": day, "type": "Actif",
            "ticker": "SALE.US", "currency": "USD", "exchange_rate": rate,
            "quantity": qty, "unit_price": price, "unit_price_eur": price * rate,
            "total_amount": qty * price, "total_amount_eur": qty * price * rate,
        }

    r = await client.post("/api/transactions/", json=tx("2024-01-15", -10, 100.0, 0.9))
    assert r.status_code == 201, r.text
    r = await client.post("/api/transactions/", json=tx(f"{date.today().year}-03-01", 4, 187.345, 0.913527))
    assert r.status_code == 201, r.text

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    sale = r.json()["details"][0]
    assert sale["sell_price"] == pytest.approx(187.345)
    assert sale["sell_currency"] == "USD"
    assert sale["sell_price_eur"] == pytest.approx(187.345 * 0.913527)


async def test_current_year_pv_excludes_jpyeur(client, db_session):
    """JPYEUR=X events are excluded from fiscal PV computation."""
    from sqlalchemy import text
    from tests.helpers import create_broker, create_product

    pid = await create_portfolio(client, "Fiscal-PV-Yen")
    acc = await create_broker(client, pid, name="Degiro")
    acc_id = acc["id"]
    await db_session.execute(
        text("UPDATE brokers SET is_cto = TRUE WHERE id = :id"), {"id": acc_id}
    )

    await create_product(client, "JPYEUR=X", name="JPY / EUR", category="Actif", instrument_type="Cash")

    from datetime import date
    current_year = date.today().year

    # Buy and sell JPYEUR (forex — excluded from fiscal)
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": "2024-01-01", "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 100000, "unit_price": 0.006, "unit_price_eur": 0.006,
        "total_amount": 600.0, "total_amount_eur": 600.0,
    })
    assert r.status_code == 201

    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": f"{current_year}-04-01", "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -50000, "unit_price": 0.0055, "unit_price_eur": 0.0055,
        "total_amount": -275.0, "total_amount_eur": -275.0,
    })
    assert r.status_code == 201

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    # JPYEUR excluded → no details
    assert r.json()["details"] == []
    assert r.json()["net_realized_pv"] == 0.0


# ── loss-harvesting candidates ───────────────────────────────────────────────

async def _make_cto_account(client, db_session, portfolio_id: int, name: str) -> int:
    from sqlalchemy import text
    from tests.helpers import create_broker

    acc = await create_broker(client, portfolio_id, name=name)
    acc_id = acc["id"]
    await db_session.execute(
        text("UPDATE brokers SET is_cto = TRUE WHERE id = :id"), {"id": acc_id}
    )
    return acc_id


async def _buy(client, portfolio_id: int, account_id: int, ticker: str,
                qty: float, unit_price: float) -> None:
    r = await client.post("/api/transactions/", json={
        "portfolio_id": portfolio_id, "account_id": account_id,
        "date": "2024-01-15", "type": "Actif", "ticker": ticker,
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -abs(qty), "unit_price": unit_price, "unit_price_eur": unit_price,
        "total_amount": -abs(qty) * unit_price, "total_amount_eur": -abs(qty) * unit_price,
    })
    assert r.status_code == 201, r.text


async def _seed_price(db_session, ticker: str, price: float, currency: str = "EUR",
                      on: str = "2024-06-01") -> None:
    from datetime import date as date_cls
    from app.models.price import AssetPrice

    db_session.add(AssetPrice(
        ticker=ticker, date=date_cls.fromisoformat(on), price=price, currency=currency, source="manual",
    ))
    await db_session.flush()


async def test_loss_harvesting_candidate_appears_for_unrealized_loss(client, db_session):
    """A currently-held CTO position priced below its CUMP appears as a candidate."""
    pid = await create_portfolio(client, "Fiscal-Loss-Basic")
    acc_id = await _make_cto_account(client, db_session, pid, "Degiro")
    await create_product(client, "LOSS.DE", name="Losing ETF", category="Actif")

    await _buy(client, pid, acc_id, "LOSS.DE", qty=10, unit_price=100.0)
    await _seed_price(db_session, "LOSS.DE", price=80.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    candidates = r.json()["loss_harvesting_candidates"]
    assert len(candidates) == 1
    c = candidates[0]
    assert c["account_id"] == acc_id
    assert c["ticker"] == "LOSS.DE"
    assert c["qty_held"] == pytest.approx(10.0, abs=1e-6)
    assert c["cump"] == pytest.approx(100.0, rel=1e-4)
    assert c["current_value_eur"] == pytest.approx(800.0, abs=0.01)
    assert c["unrealized_pv"] == pytest.approx(-200.0, abs=0.01)
    # The quote the estimate is based on, for the user to check before placing the order.
    assert c["price"] == pytest.approx(80.0)
    assert c["price_currency"] == "EUR"
    assert c["price_eur"] == pytest.approx(80.0)
    assert c["price_date"] == "2024-06-01"


async def test_loss_harvesting_candidate_quote_uses_latest_price_and_native_currency(client, db_session):
    """A USD-quoted position reports its latest USD quote, its date, and the EUR
    equivalent the loss estimate actually uses (native price x latest spot rate)."""
    pid = await create_portfolio(client, "Fiscal-Loss-Usd")
    acc_id = await _make_cto_account(client, db_session, pid, "IBKR")
    await create_product(client, "LOSS.US", name="US Stock", category="Actif")
    await create_product(client, "USDEUR=X", name="USD/EUR", category="Actif", instrument_type="Cash")

    await _buy(client, pid, acc_id, "LOSS.US", qty=10, unit_price=100.0)
    await _seed_price(db_session, "LOSS.US", price=90.0, currency="USD", on="2024-06-01")
    await _seed_price(db_session, "LOSS.US", price=80.0, currency="USD", on="2024-06-03")
    await _seed_price(db_session, "USDEUR=X", price=0.9, on="2024-06-03")

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    c = r.json()["loss_harvesting_candidates"][0]
    assert c["price"] == pytest.approx(80.0)
    assert c["price_currency"] == "USD"
    assert c["price_eur"] == pytest.approx(72.0)
    assert c["price_date"] == "2024-06-03"
    # Same EUR price as the one behind the loss estimate: 10 x 72 = 720 vs a 1000 cost basis.
    assert c["current_value_eur"] == pytest.approx(720.0, abs=0.01)
    assert c["unrealized_pv"] == pytest.approx(-280.0, abs=0.01)


async def test_loss_harvesting_excludes_unrealized_gain(client, db_session):
    """A currently-held CTO position priced above its CUMP is not a candidate."""
    pid = await create_portfolio(client, "Fiscal-Loss-Gain")
    acc_id = await _make_cto_account(client, db_session, pid, "Degiro")
    await create_product(client, "GAIN.DE", name="Winning ETF", category="Actif")

    await _buy(client, pid, acc_id, "GAIN.DE", qty=10, unit_price=100.0)
    await _seed_price(db_session, "GAIN.DE", price=120.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["loss_harvesting_candidates"] == []


async def test_loss_harvesting_excludes_non_cto_account(client, db_session):
    """A losing position held in a non-CTO account is never a candidate."""
    from tests.helpers import create_broker

    pid = await create_portfolio(client, "Fiscal-Loss-NonCTO")
    # CTO account exists (required for the endpoint to compute anything at all)
    await _make_cto_account(client, db_session, pid, "Degiro-CTO")
    non_cto_acc = await create_broker(client, pid, name="PEA-NonCTO")
    await create_product(client, "PEALOSS.PA", name="PEA Losing ETF", category="Actif")

    await _buy(client, pid, non_cto_acc["id"], "PEALOSS.PA", qty=10, unit_price=100.0)
    await _seed_price(db_session, "PEALOSS.PA", price=50.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["loss_harvesting_candidates"] == []


async def test_loss_harvesting_excludes_forex_ticker(client, db_session):
    """A losing JPYEUR=X forex position is excluded (biens meubles regime)."""
    pid = await create_portfolio(client, "Fiscal-Loss-Forex")
    acc_id = await _make_cto_account(client, db_session, pid, "Degiro")
    await create_product(client, "JPYEUR=X", name="JPY / EUR", category="Actif", instrument_type="Cash")

    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": "2024-01-01", "type": "Actif", "ticker": "JPYEUR=X",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 100000, "unit_price": 0.006, "unit_price_eur": 0.006,
        "total_amount": 600.0, "total_amount_eur": 600.0,
    })
    assert r.status_code == 201
    await _seed_price(db_session, "JPYEUR=X", price=0.004)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["loss_harvesting_candidates"] == []


async def test_loss_harvesting_excludes_fully_sold_position(client, db_session):
    """A fully-closed position (qty_held == 0) is never a candidate."""
    pid = await create_portfolio(client, "Fiscal-Loss-Closed")
    acc_id = await _make_cto_account(client, db_session, pid, "Degiro")
    await create_product(client, "CLOSED.DE", name="Closed ETF", category="Actif")

    await _buy(client, pid, acc_id, "CLOSED.DE", qty=10, unit_price=100.0)
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": "2024-06-01", "type": "Actif", "ticker": "CLOSED.DE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 10, "unit_price": 50.0, "unit_price_eur": 50.0,
        "total_amount": 500.0, "total_amount_eur": 500.0,
    })
    assert r.status_code == 201, r.text
    await _seed_price(db_session, "CLOSED.DE", price=50.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["loss_harvesting_candidates"] == []


async def test_loss_harvesting_no_transactions_returns_empty(client, db_session):
    """CTO account exists but has no transactions at all → empty candidates list."""
    pid = await create_portfolio(client, "Fiscal-Loss-Empty")
    await _make_cto_account(client, db_session, pid, "Degiro")

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["loss_harvesting_candidates"] == []


async def test_loss_harvesting_same_ticker_two_cto_accounts_not_merged(client, db_session):
    """A ticker held on two different CTO brokers (e.g. Degiro + IBKR) must surface as
    two separate candidate rows, each with its own account_id/qty/cump — never merged
    into one blended row, since a hypothetical sell executes on one specific broker
    whose own commission applies only to that account's quantity."""
    pid = await create_portfolio(client, "Fiscal-Loss-TwoAccounts")
    acc_a = await _make_cto_account(client, db_session, pid, "Degiro")
    acc_b = await _make_cto_account(client, db_session, pid, "IBKR")
    await create_product(client, "SHARED.DE", name="Shared ETF", category="Actif")

    await _buy(client, pid, acc_a, "SHARED.DE", qty=10, unit_price=100.0)
    await _buy(client, pid, acc_b, "SHARED.DE", qty=20, unit_price=90.0)
    await _seed_price(db_session, "SHARED.DE", price=50.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    candidates = r.json()["loss_harvesting_candidates"]
    assert len(candidates) == 2
    by_account = {c["account_id"]: c for c in candidates}
    assert by_account[acc_a]["qty_held"] == pytest.approx(10.0, abs=1e-6)
    assert by_account[acc_a]["cump"] == pytest.approx(100.0, rel=1e-4)
    assert by_account[acc_a]["unrealized_pv"] == pytest.approx(-500.0, abs=0.01)
    assert by_account[acc_b]["qty_held"] == pytest.approx(20.0, abs=1e-6)
    assert by_account[acc_b]["cump"] == pytest.approx(90.0, rel=1e-4)
    assert by_account[acc_b]["unrealized_pv"] == pytest.approx(-800.0, abs=0.01)


async def test_loss_harvesting_skips_ticker_with_no_price(client, db_session):
    """A held CTO position with no AssetPrice row at all is silently skipped, not crashed on."""
    pid = await create_portfolio(client, "Fiscal-Loss-NoPrice")
    acc_id = await _make_cto_account(client, db_session, pid, "Degiro")
    await create_product(client, "NOPRICE.DE", name="No Price ETF", category="Actif")

    await _buy(client, pid, acc_id, "NOPRICE.DE", qty=10, unit_price=100.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["loss_harvesting_candidates"] == []


# ── fee-inclusion fix: fiscal always folds in acquisition+disposal fees ──────
#
# Real Degiro/IBKR accounts have include_fees_in_cump=False (a deliberate choice for
# the main capital-gains page, matching how Degiro's own platform displays PRU/latent
# P&L) — but Degiro's own documentation states realized P&L always includes brokerage
# fees. A real 2025 Degiro annual report reconciled exactly with this app's numbers
# only once fiscal.py started applying both fee corrections unconditionally. These
# tests explicitly set include_fees_in_cump=False (never rely on the model's True
# default) so they actually exercise the override, and each one cross-checks /api/pv/
# to prove the main capital-gains page is completely unaffected.

async def test_current_year_pv_deducts_disposal_fee(client, db_session):
    """A linked courtage fee on a sell reduces fiscal net_realized_pv, but /api/pv/'s
    own realized_pv_total for the same ticker is untouched."""
    from sqlalchemy import text
    from tests.helpers import create_broker

    pid = await create_portfolio(client, "Fiscal-Fee-Sell")
    acc = await create_broker(client, pid, name="Degiro")
    acc_id = acc["id"]
    await db_session.execute(
        text("UPDATE brokers SET is_cto = TRUE WHERE id = :id"), {"id": acc_id}
    )

    await create_product(client, "FEE.DE", name="Fee Test ETF", category="Actif")
    await create_product(client, "FRAIS.COURTAGE.EUR", name="Frais courtage", category="Frais")

    from datetime import date
    current_year = date.today().year

    # Buy 10@100, no fee — isolates the disposal-fee effect.
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": "2024-01-15", "type": "Actif", "ticker": "FEE.DE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -10, "unit_price": 100.0, "unit_price_eur": 100.0,
        "total_amount": -1000.0, "total_amount_eur": -1000.0,
    })
    assert r.status_code == 201, r.text

    # Sell 5@120 with a 3€ courtage fee, current year.
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": f"{current_year}-03-01", "type": "Actif", "ticker": "FEE.DE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 5, "unit_price": 120.0, "unit_price_eur": 120.0,
        "total_amount": 600.0, "total_amount_eur": 600.0,
        "fees": [{"ticker": "FRAIS.COURTAGE.EUR", "amount": 3.0}],
    })
    assert r.status_code == 201, r.text

    # Fiscal: 5*(120-100) - 3 = 97.0 (fee deducted).
    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["net_realized_pv"] == pytest.approx(97.0, abs=0.01)

    # pv.py: 5*(120-100) = 100.0 — fee NOT deducted, unaffected.
    r = await client.get("/api/pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    tickers = {t["ticker"]: t for t in r.json()["tickers"]}
    assert tickers["FEE.DE"]["realized_pv_total"] == pytest.approx(100.0, abs=0.01)


async def test_current_year_pv_includes_acquisition_fee_in_cump(client, db_session):
    """A linked courtage fee on a buy is folded into CUMP for fiscal purposes even when
    include_fees_in_cump=False, while /api/pv/'s own CUMP stays fee-exclusive."""
    from sqlalchemy import text
    from tests.helpers import create_broker

    pid = await create_portfolio(client, "Fiscal-Fee-Buy")
    acc = await create_broker(client, pid, name="Degiro")
    acc_id = acc["id"]
    await db_session.execute(
        text("UPDATE brokers SET is_cto = TRUE WHERE id = :id"), {"id": acc_id}
    )
    r = await client.put(f"/api/brokers/{acc_id}/include-fees",
                          json={"include_fees_in_cump": False})
    assert r.status_code == 200, r.text

    await create_product(client, "FEE2.DE", name="Fee Test ETF 2", category="Actif")
    await create_product(client, "FRAIS.COURTAGE.EUR", name="Frais courtage", category="Frais")

    from datetime import date
    current_year = date.today().year

    # Buy 10@100 with a 3€ courtage fee → fiscal CUMP = (1000+3)/10 = 100.3.
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": "2024-01-15", "type": "Actif", "ticker": "FEE2.DE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -10, "unit_price": 100.0, "unit_price_eur": 100.0,
        "total_amount": -1000.0, "total_amount_eur": -1000.0,
        "fees": [{"ticker": "FRAIS.COURTAGE.EUR", "amount": 3.0}],
    })
    assert r.status_code == 201, r.text

    # Sell all 10@120, no fee — isolates the acquisition-fee/CUMP effect.
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": f"{current_year}-03-01", "type": "Actif", "ticker": "FEE2.DE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": 10, "unit_price": 120.0, "unit_price_eur": 120.0,
        "total_amount": 1200.0, "total_amount_eur": 1200.0,
    })
    assert r.status_code == 201, r.text

    # Fiscal: (120 - 100.3) * 10 = 197.0.
    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["net_realized_pv"] == pytest.approx(197.0, abs=0.01)

    # pv.py: CUMP excludes the fee (broker flag False) → (120-100)*10 = 200.0.
    r = await client.get("/api/pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    tickers = {t["ticker"]: t for t in r.json()["tickers"]}
    assert tickers["FEE2.DE"]["realized_pv_total"] == pytest.approx(200.0, abs=0.01)


async def test_loss_harvesting_candidate_cump_includes_acquisition_fee(client, db_session):
    """loss_harvesting_candidates' CUMP also reflects the fiscal fee-inclusion override —
    a position that would show an unrealized *gain* under pv.py's fee-exclusive CUMP can
    correctly surface as a loss-harvesting candidate once the fee is folded in."""
    from sqlalchemy import text
    from tests.helpers import create_broker

    pid = await create_portfolio(client, "Fiscal-Fee-LossCUMP")
    acc = await create_broker(client, pid, name="Degiro")
    acc_id = acc["id"]
    await db_session.execute(
        text("UPDATE brokers SET is_cto = TRUE WHERE id = :id"), {"id": acc_id}
    )
    r = await client.put(f"/api/brokers/{acc_id}/include-fees",
                          json={"include_fees_in_cump": False})
    assert r.status_code == 200, r.text

    await create_product(client, "FEELOSS.DE", name="Fee Loss ETF", category="Actif")
    await create_product(client, "FRAIS.COURTAGE.EUR", name="Frais courtage", category="Frais")

    # Buy 10@100 with a 3€ fee → fiscal CUMP = 100.3, pv.py CUMP = 100.
    r = await client.post("/api/transactions/", json={
        "portfolio_id": pid, "account_id": acc_id,
        "date": "2024-01-15", "type": "Actif", "ticker": "FEELOSS.DE",
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": -10, "unit_price": 100.0, "unit_price_eur": 100.0,
        "total_amount": -1000.0, "total_amount_eur": -1000.0,
        "fees": [{"ticker": "FRAIS.COURTAGE.EUR", "amount": 3.0}],
    })
    assert r.status_code == 201, r.text

    # Current price sits between the two CUMPs: a gain under pv.py (100.1 > 100),
    # a loss under the fiscal fee-inclusive CUMP (100.1 < 100.3).
    await _seed_price(db_session, "FEELOSS.DE", price=100.1)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    candidates = r.json()["loss_harvesting_candidates"]
    assert len(candidates) == 1
    assert candidates[0]["cump"] == pytest.approx(100.3, abs=0.001)
    assert candidates[0]["unrealized_pv"] == pytest.approx(-2.0, abs=0.01)

    # pv.py: same position shows a small unrealized *gain*, not a loss.
    r = await client.get("/api/pv/", params={"portfolio_id": pid})
    assert r.status_code == 200
    tickers = {t["ticker"]: t for t in r.json()["tickers"]}
    assert tickers["FEELOSS.DE"]["unrealized_pv"] == pytest.approx(1.0, abs=0.01)


async def _sell_this_year(client, portfolio_id: int, account_id: int, ticker: str,
                          qty: float, unit_price: float) -> None:
    from datetime import date as date_cls
    r = await client.post("/api/transactions/", json={
        "portfolio_id": portfolio_id, "account_id": account_id,
        "date": f"{date_cls.today().year}-01-02", "type": "Actif", "ticker": ticker,
        "currency": "EUR", "exchange_rate": 1.0,
        "quantity": abs(qty), "unit_price": unit_price, "unit_price_eur": unit_price,
        "total_amount": abs(qty) * unit_price, "total_amount_eur": abs(qty) * unit_price,
    })
    assert r.status_code == 201, r.text


async def test_current_year_pv_cump_leaves_out_pea_buys(client, db_session):
    """French rule: the weighted average price covers the CTO accounts only. A cheaper buy of
    the same ticker in a PEA used to pull the CTO's CUMP down (150 instead of 200)."""
    from tests.helpers import create_broker

    pid = await create_portfolio(client, "Fiscal-CUMP-PEA")
    cto_id = await _make_cto_account(client, db_session, pid, "CTO-A")
    pea = await create_broker(client, pid, name="PEA-A")
    await create_product(client, "MIX.PA", name="Mixed ETF", category="Actif")
    await _buy(client, pid, pea["id"], "MIX.PA", qty=10, unit_price=100.0)
    await _buy(client, pid, cto_id, "MIX.PA", qty=10, unit_price=200.0)
    await _sell_this_year(client, pid, cto_id, "MIX.PA", qty=5, unit_price=150.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    assert r.json()["net_realized_pv"] == pytest.approx(-250.0)  # 5 x (150 - 200)


async def test_current_year_pv_cump_pools_every_cto_account(client, db_session):
    """Two CTO accounts share one weighted average price: 10@100 and 10@200 give 150."""
    pid = await create_portfolio(client, "Fiscal-CUMP-2CTO")
    cto_a = await _make_cto_account(client, db_session, pid, "CTO-1")
    cto_b = await _make_cto_account(client, db_session, pid, "CTO-2")
    await create_product(client, "POOL.PA", name="Pooled ETF", category="Actif")
    await _buy(client, pid, cto_a, "POOL.PA", qty=10, unit_price=100.0)
    await _buy(client, pid, cto_b, "POOL.PA", qty=10, unit_price=200.0)
    await _sell_this_year(client, pid, cto_b, "POOL.PA", qty=5, unit_price=180.0)

    r = await client.get("/api/fiscal/current-year-pv/", params={"portfolio_id": pid})
    (sale,) = r.json()["details"]
    assert sale["realized_pv"] == pytest.approx(150.0)  # 5 x (180 - 150)
    assert sale["account_id"] == cto_b
