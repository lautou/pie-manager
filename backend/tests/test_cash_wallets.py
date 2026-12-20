# SPDX-License-Identifier: AGPL-3.0-or-later
"""Cash per currency (issue #186): wallets, which one a transaction moves, broker wallet
changes, and the totals that read them. See app/services/cash_service.py."""
import logging
from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.models import AccountCashBalance, AssetPrice, Broker, Pool, Portfolio, PortfolioAccount, Product, Transaction
from app.services import price_service
from app.services.cash_service import (
    account_wallets, apply_transaction_cash, broker_wallets, cash_ticker, check_forex_position_allowed,
    check_wallets_change, ensure_cash_products, is_cash_ticker, is_forex_ticker, move_wallet,
    recorded_wallet, settlement_currency, wallet_amount, wallets_value_eur,
)
from app.services.dashboard_service import get_liquidity_eur
from app.core.errors import ApiError, error_detail
from tests.factories import add_broker_account, add_portfolio, ensure_product, make_transaction
from tests.helpers import wallet_balance

USD_RATE = 0.9  # USDEUR=X spot rate seeded where a test values USD cash


async def _account(db, suffix, currency="EUR", cash_currencies=None, eur=0.0):
    portfolio = await add_portfolio(db, f"Wallets-{suffix}")
    broker = await add_broker_account(db, portfolio.id, f"WalletBroker-{suffix}", currency, wallets={"EUR": eur},
                                      cash_currencies=cash_currencies)
    return portfolio.id, broker


async def _products(db, *specs):
    for ticker, currency, instrument_type in specs:
        await ensure_product(db, ticker, currency=currency, instrument_type=instrument_type)


def _body(pid, broker, ticker, qty, price, currency, rate=1.0, d="2026-03-02", **extra):
    return {
        "portfolio_id": pid, "account_id": broker.id, "date": d, "type": "Actif", "ticker": ticker,
        "currency": currency, "exchange_rate": rate, "quantity": qty, "unit_price": price, **extra,
    }


def _broker(currency="EUR", cash_currencies=None, name="B"):
    return SimpleNamespace(currency=currency, cash_currencies=cash_currencies, name=name)


# ── Pure helpers ──────────────────────────────────────────────────────────────

def test_cash_and_forex_tickers():
    assert cash_ticker("EUR") == "LIQUIDITE.EURO"
    assert cash_ticker("USD") == "LIQUIDITE.USD"
    assert is_cash_ticker("LIQUIDITE.USD") and not is_cash_ticker("JPYEUR=X")
    assert is_forex_ticker("JPYEUR=X") and not is_forex_ticker("LIQUIDITE.EURO")
    assert not is_forex_ticker("FRAIS.JPYEUR=X")


def test_broker_wallets_main_first_without_duplicates():
    assert broker_wallets(_broker("USD", ["EUR", "USD", "GBP"])) == ["USD", "EUR", "GBP"]
    assert broker_wallets(_broker()) == ["EUR"]


@pytest.mark.parametrize("currency, tx_currency, tx_type, ticker, operation, expected", [
    ("EUR", "JPY", "Actif", "JPYEUR=X", "Achat", None),        # forex position: no cash
    ("EUR", "JPY", "Revenu", "JPYEUR=X", None, None),          # income on it: no cash either
    ("EUR", "JPY", "Frais", "JPYEUR=X", None, "EUR"),          # a fee on it is real cash
    ("EUR", "USD", "Actif", "STKU", "Attribution", None),       # share grant
    ("USD", "USD", "Actif", "STKU", "Vente", "USD"),            # own wallet
    ("EUR", "USD", "Actif", "STKU", "Vente", "EUR"),            # EUR broker converts
])
def test_settlement_currency(currency, tx_currency, tx_type, ticker, operation, expected):
    assert settlement_currency(_broker(currency), tx_currency, tx_type, ticker, operation) == expected


def test_settlement_currency_rejects_a_currency_with_no_wallet_on_a_non_eur_broker():
    with pytest.raises(ApiError) as exc:
        settlement_currency(_broker("USD", name="MS"), "GBP", "Actif", "VOD", "Achat")
    assert exc.value.status_code == 400
    assert exc.value.detail == error_detail("cash.no_wallet", "{broker} holds no {currency} cash: add {currency} to its currencies first", broker="MS", currency="GBP")


def test_wallet_amount():
    assert wallet_amount(None, -100, -90) == 0.0
    assert wallet_amount("EUR", -100, -90) == -90
    assert wallet_amount("USD", -100, -90) == -100


def test_check_forex_position_allowed():
    check_forex_position_allowed(_broker(cash_currencies=["JPY"]), "JPYEUR=X", "Frais")
    check_forex_position_allowed(_broker(cash_currencies=["JPY"]), "STKU", "Actif")
    check_forex_position_allowed(_broker(), "JPYEUR=X", "Actif")
    with pytest.raises(ApiError) as exc:
        check_forex_position_allowed(_broker(cash_currencies=["JPY"]), "JPYEUR=X", "Actif")
    assert exc.value.status_code == 400


def test_wallets_value_eur_converts_at_spot_rate():
    wallets = [SimpleNamespace(balance=100.0, currency="EUR"), SimpleNamespace(balance=50.0, currency="USD")]
    assert wallets_value_eur(wallets, {"USDEUR=X": USD_RATE}) == pytest.approx(145.0)


def test_to_eur_warns_once_per_currency_without_rate(caplog, monkeypatch):
    monkeypatch.setattr(price_service, "_missing_rate_warned", set())
    with caplog.at_level(logging.WARNING, logger="app.services.price_service"):
        assert price_service.to_eur(10.0, "CHF", {}) == 10.0
        assert price_service.to_eur(20.0, "CHF", {}) == 20.0
    assert [r.getMessage() for r in caplog.records].count(
        "No CHFEUR=X rate known: amounts in CHF are counted unconverted") == 1


# ── Wallet storage ────────────────────────────────────────────────────────────

async def test_move_wallet_creates_moves_and_ignores_no_ops(db_session):
    pid, broker = await _account(db_session, id(db_session))
    await move_wallet(db_session, pid, broker.id, "USD", 12.345)
    await move_wallet(db_session, pid, broker.id, "USD", 1.0)
    await move_wallet(db_session, pid, broker.id, None, 5.0)
    await move_wallet(db_session, pid, broker.id, "EUR", 0)
    await move_wallet(db_session, 999_999, broker.id, "USD", 5.0)  # no such account
    assert await wallet_balance(db_session, pid, broker.id, "USD") == pytest.approx(13.35)
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == 0.0
    assert await db_session.get(AccountCashBalance, (999_999, broker.id, "USD")) is None


async def test_recorded_wallet_falls_back_to_the_rule_for_a_row_without_one(db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"])
    legacy = Transaction(portfolio_id=pid, account_id=broker.id, ticker="X", type="Actif", currency="USD",
                         total_amount=-10.0, total_amount_eur=-9.0)
    assert await recorded_wallet(db_session, legacy) == "USD"
    await apply_transaction_cash(db_session, legacy)
    assert await wallet_balance(db_session, pid, broker.id, "USD") == -10.0
    orphan = Transaction(portfolio_id=pid, account_id=999_999, ticker="X", type="Actif", currency="USD")
    assert await recorded_wallet(db_session, orphan) is None
    grant = Transaction(portfolio_id=pid, account_id=broker.id, ticker="X", type="Actif", currency="USD",
                        operation="Attribution")
    assert await recorded_wallet(db_session, grant) is None


async def test_account_wallets_filters_by_broker(db_session):
    pid, b1 = await _account(db_session, id(db_session), eur=5.0)
    b2 = await add_broker_account(db_session, pid, f"Other-{id(db_session)}", wallets={"EUR": 7.0})
    assert [w.balance for w in await account_wallets(db_session, pid)] == [5.0, 7.0]
    assert [w.balance for w in await account_wallets(db_session, pid, b2.id)] == [7.0]


async def test_ensure_cash_products_creates_missing_ones_only(db_session):
    db_session.add(Product(ticker="LIQUIDITE.CHF", name="Mine", category="Actif", instrument_type="Cash", currency="CHF"))
    await db_session.flush()
    await ensure_cash_products(db_session, ["CHF", "SEK"])
    chf = await db_session.get(Product, "LIQUIDITE.CHF")
    sek = await db_session.get(Product, "LIQUIDITE.SEK")
    assert chf.name == "Mine"
    assert (sek.name, sek.category, sek.instrument_type, sek.currency) == ("Liquidités SEK", "Actif", "Cash", "SEK")


# ── Broker wallet changes ─────────────────────────────────────────────────────

async def test_check_wallets_change_refuses_removing_a_wallet_holding_cash(db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"])
    await move_wallet(db_session, pid, broker.id, "USD", 3.0)
    with pytest.raises(ApiError) as exc:
        await check_wallets_change(db_session, broker, ["EUR"])
    assert (exc.value.detail["code"], exc.value.detail["params"]["currency"]) == ("cash.wallet_not_empty", "USD")


async def test_check_wallets_change_refuses_removing_a_wallet_transactions_use(db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"])
    await _products(db_session, ("STKU.T", "USD", "Action"))
    db_session.add(Transaction(portfolio_id=pid, account_id=broker.id, date=date(2026, 1, 2), ticker="STKU.T", type="Actif",
                               currency="USD", cash_currency="USD", quantity=0, unit_price=0, unit_price_eur=0,
                               total_amount=0, total_amount_eur=0))
    await db_session.flush()
    with pytest.raises(ApiError) as exc:
        await check_wallets_change(db_session, broker, ["EUR"])
    assert (exc.value.detail["code"], exc.value.detail["params"]["currency"]) == ("cash.wallet_in_use", "USD")


async def test_check_wallets_change_deletes_an_empty_removed_wallet(db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"])
    await move_wallet(db_session, pid, broker.id, "USD", 0.004)  # rounding residue counts as zero
    await check_wallets_change(db_session, broker, ["EUR"])
    await db_session.flush()
    assert await db_session.get(AccountCashBalance, (pid, broker.id, "USD"), populate_existing=True) is None


async def test_check_wallets_change_refuses_a_wallet_in_a_forex_position_currency(db_session):
    pid, broker = await _account(db_session, id(db_session))
    await _products(db_session, ("JPYEUR=X", "EUR", "Cash"))
    db_session.add(Transaction(portfolio_id=pid, account_id=broker.id, date=date(2026, 1, 2), ticker="JPYEUR=X",
                               type="Actif", currency="JPY", quantity=1000, unit_price=1, unit_price_eur=0.006,
                               total_amount=1000, total_amount_eur=6))
    await db_session.flush()
    with pytest.raises(ApiError) as exc:
        await check_wallets_change(db_session, broker, ["EUR", "JPY"])
    assert (exc.value.detail["code"], exc.value.detail["params"]["currency"]) == ("cash.wallet_forex_conflict", "JPY")
    await check_wallets_change(db_session, broker, ["EUR", "USD"])
    assert await db_session.get(Product, "LIQUIDITE.USD") is not None


# ── Transactions moving wallets ───────────────────────────────────────────────

async def test_usd_deposit_trade_and_delete_move_the_usd_wallet(client, db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"], eur=100.0)
    await _products(db_session, ("LIQUIDITE.USD", "USD", "Cash"), ("STKU.T", "USD", "Action"))
    r = await client.post("/api/transactions/", json=_body(pid, broker, "LIQUIDITE.USD", 500, 1, "USD", USD_RATE))
    assert r.status_code == 201, r.text
    assert r.json()["cash_currency"] == "USD"
    buy = await client.post("/api/transactions/", json=_body(pid, broker, "STKU.T", -2, 100, "USD", USD_RATE, operation="Achat"))
    assert buy.status_code == 201, buy.text
    assert await wallet_balance(db_session, pid, broker.id, "USD") == 300
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == 100
    assert (await client.delete(f"/api/transactions/{buy.json()['id']}")).status_code == 204
    assert await wallet_balance(db_session, pid, broker.id, "USD") == 500


async def test_usd_trade_on_eur_broker_without_usd_wallet_has_no_usd_running_balance(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=1000.0)
    await _products(db_session, ("STKU.T", "USD", "Action"))
    r = await client.post("/api/transactions/", json=_body(pid, broker, "STKU.T", -2, 100, "USD", USD_RATE, operation="Achat"))
    assert r.status_code == 201
    assert r.json()["balance_currency"] is None
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == 820


async def test_currency_without_wallet_on_a_usd_broker_is_rejected(client, db_session):
    pid, broker = await _account(db_session, id(db_session), currency="USD")
    await _products(db_session, ("AIR.T", "EUR", "Action"))
    r = await client.post("/api/transactions/", json=_body(pid, broker, "AIR.T", -1, 100, "EUR", operation="Achat"))
    assert r.status_code == 400
    assert (r.json()["detail"]["code"], r.json()["detail"]["params"]["currency"]) == ("cash.no_wallet", "EUR")


async def test_forex_position_refused_where_the_currency_is_held_in_cash(client, db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["JPY"])
    await _products(db_session, ("JPYEUR=X", "EUR", "Cash"))
    r = await client.post("/api/transactions/", json=_body(pid, broker, "JPYEUR=X", 1000, 1, "JPY", 0.006))
    assert r.status_code == 400


async def test_edit_into_a_forex_position_refused_where_the_currency_is_held_in_cash(client, db_session):
    """Editing a row into a forex position runs the same check as creating one."""
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["JPY"])
    await _products(db_session, ("LIQUIDITE.JPY", "JPY", "Cash"), ("JPYEUR=X", "EUR", "Cash"))
    r = await client.post("/api/transactions/", json=_body(pid, broker, "LIQUIDITE.JPY", 1000, 1, "JPY", 0.006))
    assert r.status_code == 201, r.text
    r = await client.put(f"/api/transactions/{r.json()['id']}", json={"ticker": "JPYEUR=X"})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "cash.forex_position_conflict"


async def test_edit_keeps_the_recorded_wallet_and_moves_only_the_difference(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=1000.0)
    await _products(db_session, ("STKU.T", "USD", "Action"))
    r = await client.post("/api/transactions/", json=_body(pid, broker, "STKU.T", -2, 100, "USD", USD_RATE, operation="Achat"))
    tx_id = r.json()["id"]
    # The broker starts holding USD afterwards: the old row stays settled in EUR.
    broker.cash_currencies = ["USD"]
    await db_session.flush()
    r = await client.put(f"/api/transactions/{tx_id}", json={"quantity": -3})
    assert r.status_code == 200, r.text
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == 730
    assert await wallet_balance(db_session, pid, broker.id, "USD") == 0
    # Changing its currency re-decides the wallet: EUR gets its 270 back, USD pays 300.
    r = await client.put(f"/api/transactions/{tx_id}", json={"currency": "USD", "ticker": "STKU.T", "date": "2026-03-03"})
    assert r.status_code == 200
    r = await client.put(f"/api/transactions/{tx_id}", json={"operation": "Vente"})
    assert r.status_code == 200
    tx = await db_session.get(Transaction, tx_id, populate_existing=True)
    assert tx.cash_currency == "USD"
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == 1000
    assert await wallet_balance(db_session, pid, broker.id, "USD") == -300


async def test_forex_fee_feeds_its_currency_running_balance(client, db_session):
    """A JPY fee linked to a JPYEUR=X row is taken from the JPY position, so it feeds the JPY
    running balance even though its cash comes from the EUR wallet."""
    pid, broker = await _account(db_session, id(db_session), eur=1000.0)
    await _products(db_session, ("JPYEUR=X", "EUR", "Cash"))
    db_session.add(Product(ticker="FRAIS.COURTAGE.JPY", name="c", category="Frais", fee_type="Courtage", currency="JPY"))
    await db_session.flush()
    first = await client.post("/api/transactions/", json=_body(pid, broker, "JPYEUR=X", 10000, 1, "JPY", 0.006, d="2026-03-01"))
    assert first.status_code == 201
    # Opening balances the running chains build on (the account's first row has none).
    opening = await db_session.get(Transaction, first.json()["id"])
    opening.balance_eur, opening.balance_currency = 60.0, 10000.0
    await db_session.flush()
    r = await client.post("/api/transactions/", json=_body(
        pid, broker, "JPYEUR=X", 5000, 1, "JPY", 0.006, fees=[{"ticker": "FRAIS.COURTAGE.JPY", "amount": 100}]))
    assert r.status_code == 201, r.text
    fee = (await db_session.execute(select(Transaction).where(Transaction.linked_transaction_id == r.json()["id"]))).scalar_one()
    await db_session.refresh(fee)
    assert (fee.cash_currency, fee.balance_currency) == ("EUR", 14900)
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == pytest.approx(999.4)
    # Removing the fee shifts the later JPY balance back.
    r = await client.put(f"/api/transactions/{r.json()['id']}", json={"fees": []})
    assert r.status_code == 200
    assert await wallet_balance(db_session, pid, broker.id, "EUR") == 1000


async def test_unlinked_legacy_fee_without_running_balance_gets_one_on_edit(client, db_session):
    pid, broker = await _account(db_session, id(db_session))
    await _products(db_session, ("JPYEUR=X", "EUR", "Cash"))
    db_session.add(Product(ticker="FRAIS.INT.JPY", name="i", category="Frais", fee_type="Intérêts négatifs", currency="JPY"))
    db_session.add(Transaction(portfolio_id=pid, account_id=broker.id, date=date(2026, 1, 1), ticker="JPYEUR=X",
                               type="Actif", currency="JPY", exchange_rate=0.006, quantity=1000, unit_price=1, unit_price_eur=0.006,
                               total_amount=1000, total_amount_eur=6, balance_eur=6, balance_currency=1000))
    fee = Transaction(portfolio_id=pid, account_id=broker.id, date=date(2026, 1, 2), ticker="FRAIS.INT.JPY",
                      type="Frais", currency="JPY", exchange_rate=0.006, quantity=-1, unit_price=10, unit_price_eur=0.06,
                      total_amount=-10, total_amount_eur=-0.06, balance_eur=5.94, cash_currency="EUR")
    db_session.add(fee)
    await db_session.flush()
    r = await client.put(f"/api/transactions/{fee.id}", json={"date": "2026-01-02"})
    assert r.status_code == 200
    assert r.json()["balance_currency"] == 990


# ── Brokers API ───────────────────────────────────────────────────────────────

async def test_create_broker_normalizes_wallets_and_creates_cash_products(client, db_session):
    pid = (await client.post("/api/portfolios/", json={"name": f"BW-{id(db_session)}"})).json()["id"]
    r = await client.post("/api/brokers/", json={
        "name": f"MSW-{id(db_session)}", "currency": "usd", "cash_currencies": ["eur", "USD", "EUR"], "portfolio_ids": [pid],
    })
    assert r.status_code == 201, r.text
    assert (r.json()["currency"], r.json()["cash_currencies"]) == ("USD", ["EUR"])
    assert await db_session.get(Product, "LIQUIDITE.USD") is not None
    r = await client.post("/api/brokers/", json={"name": "x", "cash_currencies": []})
    assert r.json()["cash_currencies"] is None


@pytest.mark.parametrize("body", [{"currency": "EURO"}, {"cash_currencies": ["U1D"]}])
async def test_create_broker_rejects_bad_currency_codes(client, body):
    r = await client.post("/api/brokers/", json={"name": "bad", **body})
    assert r.status_code == 422


async def test_update_broker_wallets(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=0.0)
    r = await client.put(f"/api/brokers/{broker.id}", json={"cash_currencies": ["USD"]})
    assert r.status_code == 200, r.text
    assert r.json()["cash_currencies"] == ["USD"]
    # Switch the main wallet to USD (EUR wallet empty, unused): USD is no longer "other".
    r = await client.put(f"/api/brokers/{broker.id}", json={"currency": "USD", "name": "Renamed"})
    assert r.status_code == 200, r.text
    assert (r.json()["currency"], r.json()["cash_currencies"], r.json()["name"]) == ("USD", None, "Renamed")
    assert (await client.put(f"/api/brokers/{broker.id}", json={"currency": None})).status_code == 422


async def test_update_broker_refuses_dropping_a_wallet_with_cash(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=10.0)
    r = await client.put(f"/api/brokers/{broker.id}", json={"currency": "USD"})
    assert r.status_code == 400


async def test_relinking_portfolios_keeps_existing_wallets(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=42.0)
    other = (await client.post("/api/portfolios/", json={"name": f"BW2-{id(db_session)}"})).json()["id"]
    r = await client.put(f"/api/brokers/{broker.id}/portfolios", json={"portfolio_ids": [pid, other]})
    assert r.status_code == 200
    assert sorted(r.json()["portfolio_ids"]) == sorted([pid, other])
    assert await wallet_balance(db_session, pid, broker.id) == 42.0
    r = await client.put(f"/api/brokers/{broker.id}/portfolios", json={"portfolio_ids": [pid]})
    assert r.json()["portfolio_ids"] == [pid]


async def test_unlinking_a_portfolio_refuses_an_account_holding_cash(client, db_session):
    """Unlinking would delete the account and, by cascade, its wallets: refused while one
    still holds cash, the account and its balance kept."""
    pid, broker = await _account(db_session, id(db_session), eur=42.0)
    r = await client.put(f"/api/brokers/{broker.id}/portfolios", json={"portfolio_ids": []})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "broker.account_has_cash"
    assert r.json()["detail"]["params"]["currency"] == "EUR"
    assert await wallet_balance(db_session, pid, broker.id) == 42.0


async def test_unlinking_a_portfolio_refuses_an_account_with_transactions(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=0.004)  # below the tolerance
    await _products(db_session, ("UNL.PA", "EUR", "ETF"))
    db_session.add(make_transaction(pid, broker.id, "UNL.PA", -1, 10.0, date(2026, 3, 2)))
    await db_session.flush()
    r = await client.put(f"/api/brokers/{broker.id}/portfolios", json={"portfolio_ids": []})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "broker.account_has_transactions"
    assert r.json()["detail"]["params"]["count"] == 1


async def test_unlinking_an_unused_empty_account_is_allowed(client, db_session):
    pid, broker = await _account(db_session, id(db_session), eur=0.004)
    r = await client.put(f"/api/brokers/{broker.id}/portfolios", json={"portfolio_ids": []})
    assert r.status_code == 200
    assert r.json()["portfolio_ids"] == []
    assert await db_session.get(PortfolioAccount, (pid, broker.id)) is None


async def test_summary_and_dashboard_value_every_wallet_at_todays_rate(client, db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"], eur=100.0)
    await move_wallet(db_session, pid, broker.id, "USD", 50.0)
    await _products(db_session, ("USDEUR=X", "EUR", "Cash"))
    db_session.add(AssetPrice(ticker="USDEUR=X", date=date(2026, 3, 1), price=USD_RATE, currency="EUR"))
    await db_session.flush()
    r = await client.get("/api/brokers/summary", params={"portfolio_id": pid})
    summary = r.json()[0]
    assert summary["cash_balances"] == [
        {"currency": "EUR", "balance": 100.0, "balance_eur": 100.0},
        {"currency": "USD", "balance": 50.0, "balance_eur": 45.0},
    ]
    assert summary["cash_balance_eur"] == 145.0
    assert await get_liquidity_eur(db_session, pid) == 145.0


async def test_liquidity_is_zero_without_wallets(db_session):
    portfolio = Portfolio(name=f"NoWallet-{id(db_session)}")
    db_session.add(portfolio)
    await db_session.flush()
    assert await get_liquidity_eur(db_session, portfolio.id) == 0.0


# ── Price sync ────────────────────────────────────────────────────────────────

async def test_active_tickers_include_the_rate_of_every_currency_in_use(db_session):
    db_session.add_all([
        Product(ticker="VOD.T", name="v", category="Actif", instrument_type="Action", currency="GBp"),
        Product(ticker="JPYEUR=X", name="j", category="Actif", instrument_type="Cash", currency="EUR"),
        Product(ticker="FRAIS.X.JPY", name="f", category="Frais", currency="JPY"),
        Broker(name=f"PS-{id(db_session)}", currency="CHF", cash_currencies=["SEK"]),
    ])
    await db_session.flush()
    tickers = await price_service.get_active_tickers(db_session)
    rates = [(t, c) for t, c in tickers if t.endswith("EUR=X")]
    assert {("GBPEUR=X", "EUR"), ("JPYEUR=X", "EUR"), ("CHFEUR=X", "EUR"), ("SEKEUR=X", "EUR")} <= set(rates)
    assert [t for t, _ in rates].count("JPYEUR=X") == 1
    assert "GBpEUR=X" not in [t for t, _ in rates]
    sek = await db_session.get(Product, "SEKEUR=X")
    assert (sek.name, sek.instrument_type, sek.currency) == ("SEK/EUR", "Cash", "EUR")


async def test_first_usd_rows_of_a_usd_wallet_start_the_usd_running_balance(client, db_session):
    """The first USD rows of an account start the USD chain from zero (issue #209), even when
    the EUR chain already has a balance: the sale, then its fractional execution, then its
    tracked USD fee, in id order on the same day."""
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"])
    await _products(db_session, ("LIQUIDITE.EURO", "EUR", "Cash"), ("STKU.T", "USD", "Action"))
    db_session.add(Product(ticker="FRAIS.COURTAGE.USD", name="c", category="Frais", fee_type="Courtage", currency="USD"))
    db_session.add(Transaction(portfolio_id=pid, account_id=broker.id, date=date(2026, 1, 1), ticker="LIQUIDITE.EURO",
                               type="Actif", currency="EUR", exchange_rate=1, quantity=100, unit_price=1, unit_price_eur=1,
                               total_amount=100, total_amount_eur=100, balance_eur=100, balance_currency=100,
                               cash_currency="EUR"))
    await db_session.flush()
    r = await client.post("/api/transactions/", json=_body(
        pid, broker, "STKU.T", 2, 100, "USD", USD_RATE, operation="Vente",
        fees=[{"ticker": "FRAIS.COURTAGE.USD", "amount": 1}],
        additional_executions=[{"date": "2026-03-02", "quantity": 1, "unit_price": 101}],
    ))
    assert r.status_code == 201, r.text
    rows = (await db_session.execute(select(Transaction).where(
        Transaction.account_id == broker.id, Transaction.currency == "USD").order_by(Transaction.id))).scalars().all()
    for row in rows:
        await db_session.refresh(row)
    assert [row.balance_currency for row in rows] == [200, 301, 300]
    assert {row.cash_currency for row in rows} == {"USD"}
    assert await wallet_balance(db_session, pid, broker.id, "USD") == pytest.approx(200 + 101 - 1)


async def test_update_broker_with_null_cash_currencies_clears_them(client, db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"])
    r = await client.put(f"/api/brokers/{broker.id}", json={"cash_currencies": None})
    assert r.status_code == 200, r.text
    assert r.json()["cash_currencies"] is None


async def test_dashboard_details_cash_per_currency(client, db_session):
    pid, broker = await _account(db_session, id(db_session), cash_currencies=["USD"], eur=100.0)
    b2 = Broker(name=f"Second-{id(db_session)}", currency="USD")
    db_session.add(b2)
    await db_session.flush()
    db_session.add(PortfolioAccount(portfolio_id=pid, broker_id=b2.id))
    await db_session.flush()
    await move_wallet(db_session, pid, broker.id, "USD", 50.0)
    await move_wallet(db_session, pid, b2.id, "USD", 10.0)
    await _products(db_session, ("USDEUR=X", "EUR", "Cash"))
    db_session.add(AssetPrice(ticker="USDEUR=X", date=date(2026, 3, 1), price=USD_RATE, currency="EUR"))
    db_session.add(Pool(portfolio_id=pid, name="P", strategy="Offensive", target_pct=1.0))
    await db_session.flush()
    r = await client.get("/api/dashboard/", params={"portfolio_id": pid})
    assert r.status_code == 200
    assert r.json()["cash_by_currency"] == [
        {"currency": "EUR", "balance": 100.0, "balance_eur": 100.0},
        {"currency": "USD", "balance": 60.0, "balance_eur": 54.0},
    ]
    assert r.json()["liquidity_eur"] == 154.0


async def test_cash_by_currency_is_empty_without_wallets(db_session):
    from app.services.dashboard_service import get_cash_by_currency
    portfolio = Portfolio(name=f"NoCash-{id(db_session)}")
    db_session.add(portfolio)
    await db_session.flush()
    assert await get_cash_by_currency(db_session, portfolio.id) == []
