# SPDX-License-Identifier: AGPL-3.0-or-later
"""Issue #173: linked fees entered exactly as the broker shows them — any number per
transaction, each in EUR or the transaction's own currency, converted at the transaction's
rate — plus the forex-position adjustment rules that come with them and the per-broker
default fee lines setting."""
from tests.helpers import eur_wallet, wallet_balance

from datetime import date

import pytest
from sqlalchemy import select

from app.models.broker import Broker
from app.models.portfolio import Portfolio
from app.models.portfolio_account import PortfolioAccount
from app.models.price import AssetPrice
from app.models.product import Product
from app.models.transaction import Transaction
from app.services.pv_service import compute_capital_gains

RATE = 0.9  # USD → EUR rate of every USD line below


async def _setup(db_session, suffix, n_brokers=1, cash=10_000.0, usd_wallet=False):
    """usd_wallet: the brokers also hold USD cash (issue #186), so USD rows move that wallet
    and feed the USD running balance; without it the broker settles them in EUR."""
    portfolio = Portfolio(name=f"Fees173-{suffix}")
    db_session.add(portfolio)
    await db_session.flush()
    brokers = []
    for i in range(n_brokers):
        b = Broker(name=f"Broker{i}-{suffix}", currency="EUR", cash_currencies=["USD"] if usd_wallet else None)
        db_session.add(b)
        await db_session.flush()
        db_session.add(PortfolioAccount(portfolio_id=portfolio.id, broker_id=b.id, cash_balances=eur_wallet(cash)))
        brokers.append(b)
    share = f"SHARE.US.{suffix}"
    db_session.add(Product(ticker=share, name="US share", category="Actif", instrument_type="Action", currency="USD"))
    await db_session.flush()
    for b in brokers:
        # Opening rows the running-balance chains build on (EUR, and the USD chain at 0).
        db_session.add(Transaction(
            portfolio_id=portfolio.id, account_id=b.id, date=date(2026, 1, 1), type="Actif", ticker=share,
            currency="USD", exchange_rate=RATE, quantity=0, unit_price=0, unit_price_eur=0,
            total_amount=0, total_amount_eur=0, balance_eur=cash, balance_currency=0, operation="Achat",
        ))
    for ticker, currency, fee_type in (
        (f"FRAIS.COURTAGE.USD.{suffix}", "USD", "Courtage"),
        (f"FRAIS.BOURSE.USD.{suffix}", "USD", "Bourse"),
        (f"FRAIS.TAXE.GBP.{suffix}", "GBP", "Impôts"),
        (f"FRAIS.COURTAGE.EUR.{suffix}", "EUR", "Courtage"),
    ):
        db_session.add(Product(ticker=ticker, name=ticker, category="Frais", fee_type=fee_type, currency=currency))
    await db_session.flush()
    return portfolio.id, brokers, share


def _fee(kind, suffix):
    return {"COURTAGE.USD": f"FRAIS.COURTAGE.USD.{suffix}", "BOURSE.USD": f"FRAIS.BOURSE.USD.{suffix}",
            "TAXE.GBP": f"FRAIS.TAXE.GBP.{suffix}", "COURTAGE.EUR": f"FRAIS.COURTAGE.EUR.{suffix}"}[kind]


def _trade(pid, broker, ticker, qty, price, d=date(2026, 3, 2), currency="USD", rate=RATE, operation=None, fees=()):
    return {
        "portfolio_id": pid, "account_id": broker.id, "date": d.isoformat(), "type": "Actif",
        "ticker": ticker, "currency": currency, "exchange_rate": rate, "quantity": qty, "unit_price": price,
        "operation": operation or ("Vente" if qty > 0 else "Achat"),
        "fees": [{"ticker": t, "amount": a} for t, a in fees],
    }


async def _linked(db_session, parent_id):
    rows = (await db_session.execute(
        select(Transaction).where(Transaction.linked_transaction_id == parent_id).order_by(Transaction.id)
    )).scalars().all()
    for r in rows:
        await db_session.refresh(r)
    return rows


async def _cash(db_session, pid, broker):
    return await wallet_balance(db_session, pid, broker.id)


# ── Creation ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_usd_fees_on_usd_sale_keep_their_currency_and_use_the_line_rate(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    r = await client.post("/api/transactions/", json=_trade(pid, b, share, -10, 100.0, d=date(2026, 3, 1)))
    assert r.status_code == 201
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, share, 10, 120.0, fees=[(_fee("COURTAGE.USD", s), 5.0), (_fee("BOURSE.USD", s), 0.03)]))
    assert r.status_code == 201, r.text
    fees = await _linked(db_session, r.json()["id"])
    assert [(f.ticker, f.currency, f.total_amount, f.exchange_rate) for f in fees] == [
        (_fee("COURTAGE.USD", s), "USD", -5.0, RATE), (_fee("BOURSE.USD", s), "USD", -0.03, RATE)]
    assert fees[0].total_amount_eur == pytest.approx(-4.5)
    assert fees[1].total_amount_eur == pytest.approx(-0.027)
    # No USD wallet: the broker settled everything in EUR, so no USD running balance.
    assert [f.cash_currency for f in fees] == ["EUR", "EUR"]
    assert [f.balance_currency for f in fees] == [None, None]
    assert await _cash(db_session, pid, b) == pytest.approx(10_000 - 900 + 1080 - 4.5 - 0.03, abs=0.01)


@pytest.mark.asyncio
async def test_usd_fees_on_usd_sale_move_the_usd_wallet(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s, usd_wallet=True)
    r = await client.post("/api/transactions/", json=_trade(pid, b, share, -10, 100.0, d=date(2026, 3, 1)))
    assert r.status_code == 201
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, share, 10, 120.0, fees=[(_fee("COURTAGE.USD", s), 5.0), (_fee("BOURSE.USD", s), 0.03)]))
    assert r.status_code == 201, r.text
    fees = await _linked(db_session, r.json()["id"])
    assert [f.cash_currency for f in fees] == ["USD", "USD"]
    # USD running balance chain: buy -1000, sale +1200, then the two fees.
    assert fees[0].balance_currency == pytest.approx(195.0)
    assert fees[1].balance_currency == pytest.approx(194.97)
    assert await wallet_balance(db_session, pid, b.id, "USD") == pytest.approx(194.97, abs=0.01)
    assert await _cash(db_session, pid, b) == pytest.approx(10_000)


@pytest.mark.asyncio
async def test_same_sale_same_realized_pv_with_usd_fees_or_eur_preconverted(client, db_session):
    """Acceptance criterion: entering the fees in USD gives the same realized PV as entering
    them in EUR pre-converted at the line's rate."""
    s = id(db_session)
    pid, (b0, b1), share = await _setup(db_session, s, n_brokers=2)
    for broker, fees in (
        (b0, [(_fee("COURTAGE.USD", s), 5.0), (_fee("BOURSE.USD", s), 0.03)]),
        (b1, [(_fee("COURTAGE.EUR", s), 5.0 * RATE + 0.03 * RATE)]),
    ):
        assert (await client.post("/api/transactions/", json=_trade(pid, broker, share, -10, 100.0, d=date(2026, 3, 1)))).status_code == 201
        assert (await client.post("/api/transactions/", json=_trade(pid, broker, share, 10, 120.0, fees=fees))).status_code == 201
    pv = [await compute_capital_gains(db_session, pid, account_id=b.id, force_include_fees=True) for b in (b0, b1)]
    assert pv[0].total_realized_pv == pytest.approx(pv[1].total_realized_pv, abs=0.01)
    assert pv[0].total_realized_pv == pytest.approx(1080 - 900 - 4.527, abs=0.01)


@pytest.mark.parametrize("fee_kind, amount, expected", [
    ("TAXE.GBP", 1.0, "fee.wrong_currency"),            # a third currency would need a second rate
    ("UNKNOWN", 1.0, "fee.unknown_product"),
    ("SHARE", 1.0, "fee.unknown_product"),  # a non-Frais product is not a fee
    ("COURTAGE.USD", -1.0, "fee.amount_not_positive"),
])
@pytest.mark.asyncio
async def test_invalid_fee_lines_are_rejected(client, db_session, fee_kind, amount, expected):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    ticker = {"UNKNOWN": "FRAIS.NOPE", "SHARE": share}.get(fee_kind) or _fee(fee_kind, s)
    r = await client.post("/api/transactions/", json=_trade(pid, b, share, -1, 10.0, fees=[(ticker, amount)]))
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == expected


@pytest.mark.asyncio
async def test_attribution_never_carries_fees(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, share, -1, 0.0, operation="Attribution", fees=[(_fee("COURTAGE.USD", s), 1.0)]))
    assert r.status_code == 400


@pytest.mark.asyncio
async def test_zero_amount_line_is_skipped(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    r = await client.post("/api/transactions/", json=_trade(pid, b, share, -1, 10.0, fees=[(_fee("COURTAGE.USD", s), 0.0)]))
    assert r.status_code == 201
    assert await _linked(db_session, r.json()["id"]) == []


@pytest.mark.asyncio
async def test_standard_eur_fee_products_are_created_on_first_use(client, db_session):
    """A fresh install has no FRAIS.COURTAGE.EUR/FRAIS.TTF.EUR product: entering a commission
    and a TTF must keep working, as it did when those tickers were hard-coded."""
    s = id(db_session)
    pid, (b,), _ = await _setup(db_session, s)
    for ticker in ("FRAIS.COURTAGE.EUR", "FRAIS.TTF.EUR"):
        existing = (await db_session.execute(select(Product).where(Product.ticker == ticker))).scalar_one_or_none()
        if existing is not None:
            await db_session.delete(existing)
    eur_share = f"SHARE.FR.{s}"
    db_session.add(Product(ticker=eur_share, name="FR share", category="Actif", instrument_type="Action", currency="EUR"))
    await db_session.flush()
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, eur_share, -5, 20.0, currency="EUR", rate=1.0,
        fees=[("FRAIS.COURTAGE.EUR", 1.5), ("FRAIS.TTF.EUR", 0.3)]))
    assert r.status_code == 201, r.text
    created = {p.ticker: p for p in (await db_session.execute(
        select(Product).where(Product.ticker.in_(["FRAIS.COURTAGE.EUR", "FRAIS.TTF.EUR"])))).scalars().all()}
    assert {t: (p.category, p.fee_type, p.currency) for t, p in created.items()} == {
        "FRAIS.COURTAGE.EUR": ("Frais", "Courtage", "EUR"), "FRAIS.TTF.EUR": ("Frais", "TTF", "EUR")}


@pytest.mark.asyncio
async def test_deposit_can_carry_a_linked_fee(client, db_session):
    s = id(db_session)
    pid, (b,), _ = await _setup(db_session, s)
    cash = f"LIQUIDITE.{s}"
    db_session.add(Product(ticker=cash, name="Cash", category="Actif", instrument_type="Cash", currency="EUR"))
    await db_session.flush()
    body = _trade(pid, b, cash, 100.0, 1.0, currency="EUR", rate=1.0, fees=[(_fee("COURTAGE.EUR", s), 0.8)])
    body["operation"] = None
    r = await client.post("/api/transactions/", json=body)
    assert r.status_code == 201, r.text
    assert [f.total_amount for f in await _linked(db_session, r.json()["id"])] == [-0.8]


@pytest.mark.asyncio
async def test_backfilled_usd_fee_shifts_later_usd_balances(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s, usd_wallet=True)
    early = await client.post("/api/transactions/", json=_trade(pid, b, share, -10, 100.0, d=date(2026, 3, 1)))
    later = await client.post("/api/transactions/", json=_trade(pid, b, share, 2, 110.0, d=date(2026, 3, 10)))
    assert early.status_code == later.status_code == 201
    before = later.json()["balance_currency"]
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, share, 3, 105.0, d=date(2026, 3, 5), fees=[(_fee("COURTAGE.USD", s), 4.0)]))
    assert r.status_code == 201
    later_row = (await db_session.execute(select(Transaction).where(Transaction.id == later.json()["id"]))).scalar_one()
    await db_session.refresh(later_row)
    # +315 from the backfilled sale, -4 from its USD fee
    assert later_row.balance_currency == pytest.approx(before + 315 - 4)


# ── Editing ───────────────────────────────────────────────────────────────────

async def _sale_with_fees(client, db_session, s, pid, b, share):
    assert (await client.post("/api/transactions/", json=_trade(pid, b, share, -10, 100.0, d=date(2026, 3, 1)))).status_code == 201
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, share, 10, 120.0, fees=[(_fee("COURTAGE.USD", s), 5.0), (_fee("COURTAGE.EUR", s), 2.0)]))
    assert r.status_code == 201
    return r.json()["id"]


@pytest.mark.asyncio
async def test_resaving_unchanged_fees_leaves_every_fee_row_untouched(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    parent_id = await _sale_with_fees(client, db_session, s, pid, b, share)
    before = [(f.id, f.total_amount, f.total_amount_eur, f.balance_eur, f.balance_currency) for f in await _linked(db_session, parent_id)]
    cash_before = await _cash(db_session, pid, b)
    r = await client.put(f"/api/transactions/{parent_id}", json={
        "date": "2026-03-02", "quantity": 10, "unit_price": 120.0, "exchange_rate": RATE, "currency": "USD",
        "fees": [{"ticker": _fee("COURTAGE.USD", s), "amount": 5.0}, {"ticker": _fee("COURTAGE.EUR", s), "amount": 2.0}],
    })
    assert r.status_code == 200
    after = [(f.id, f.total_amount, f.total_amount_eur, f.balance_eur, f.balance_currency) for f in await _linked(db_session, parent_id)]
    assert after == before
    assert await _cash(db_session, pid, b) == cash_before


@pytest.mark.asyncio
async def test_changed_and_removed_fees_are_fully_reversed(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s, usd_wallet=True)
    parent_id = await _sale_with_fees(client, db_session, s, pid, b, share)
    later = await client.post("/api/transactions/", json=_trade(pid, b, share, -1, 100.0, d=date(2026, 3, 20)))
    later_id = later.json()["id"]
    eur_fee_id = [f.id for f in await _linked(db_session, parent_id) if f.currency == "EUR"][0]
    cash_before = await _cash(db_session, pid, b)
    usd_before = await wallet_balance(db_session, pid, b.id, "USD")
    later_row = (await db_session.execute(select(Transaction).where(Transaction.id == later_id))).scalar_one()
    await db_session.refresh(later_row)
    later_eur, later_usd = later_row.balance_eur, later_row.balance_currency

    # USD fee 5 → 7, EUR fee removed.
    r = await client.put(f"/api/transactions/{parent_id}", json={"fees": [{"ticker": _fee("COURTAGE.USD", s), "amount": 7.0}]})
    assert r.status_code == 200
    fees = await _linked(db_session, parent_id)
    assert [(f.ticker, f.total_amount) for f in fees] == [(_fee("COURTAGE.USD", s), -7.0)]
    assert eur_fee_id not in [f.id for f in fees]
    # cash: -2 USD more on the USD fee, +2 € back from the removed EUR fee
    assert await wallet_balance(db_session, pid, b.id, "USD") == pytest.approx(usd_before - 2.0, abs=0.01)
    assert await _cash(db_session, pid, b) == pytest.approx(cash_before + 2.0, abs=0.01)
    await db_session.refresh(later_row)
    assert later_row.balance_eur == pytest.approx(later_eur - 1.8 + 2.0, abs=0.01)
    assert later_row.balance_currency == pytest.approx(later_usd - 2.0, abs=0.01)


@pytest.mark.asyncio
async def test_rate_change_recomputes_a_usd_fee_but_keeps_a_eur_fee(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    parent_id = await _sale_with_fees(client, db_session, s, pid, b, share)
    eur_fee_id = [f.id for f in await _linked(db_session, parent_id) if f.currency == "EUR"][0]
    r = await client.put(f"/api/transactions/{parent_id}", json={
        "exchange_rate": 0.8,
        "fees": [{"ticker": _fee("COURTAGE.USD", s), "amount": 5.0}, {"ticker": _fee("COURTAGE.EUR", s), "amount": 2.0}],
    })
    assert r.status_code == 200
    fees = {f.currency: f for f in await _linked(db_session, parent_id)}
    assert fees["USD"].total_amount_eur == pytest.approx(-4.0)
    assert fees["EUR"].id == eur_fee_id


@pytest.mark.asyncio
async def test_resending_unchanged_amounts_does_not_rewrite_stored_eur_values(client, db_session):
    """The edit form resends quantity/price/rate even when untouched: a historical row stored
    with a rounded unit_price_eur must not be recomputed (it would shift later balances)."""
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    r = await client.post("/api/transactions/", json=_trade(pid, b, share, -3, 9.413, currency="EUR", rate=1.0))
    tx = (await db_session.execute(select(Transaction).where(Transaction.id == r.json()["id"]))).scalar_one()
    tx.unit_price_eur, tx.total_amount_eur = 9.41, -28.24  # as historical data stores them
    await db_session.flush()
    r = await client.put(f"/api/transactions/{tx.id}", json={"quantity": -3, "unit_price": 9.413, "exchange_rate": 1.0})
    assert r.status_code == 200
    await db_session.refresh(tx)
    assert (tx.unit_price_eur, tx.total_amount_eur) == (9.41, -28.24)


@pytest.mark.asyncio
async def test_fee_lines_are_ignored_on_a_fractional_order(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    body = _trade(pid, b, share, -2, 10.0, fees=[(_fee("COURTAGE.USD", s), 1.0)])
    body["additional_executions"] = [{"date": "2026-03-03", "quantity": -1, "unit_price": 11.0, "exchange_rate": RATE}]
    r = await client.post("/api/transactions/", json=body)
    assert r.status_code == 201
    parent_id = r.json()["id"]
    r = await client.put(f"/api/transactions/{parent_id}", json={"fees": []})
    assert r.status_code == 200
    assert [f.total_amount for f in await _linked(db_session, parent_id)] == [-1.0]


# ── Forex position adjustment ─────────────────────────────────────────────────

async def _forex(db_session, s):
    fx = f"USDEUR=X.{s}"
    db_session.add(Product(ticker=fx, name="USD/EUR", category="Actif", instrument_type="Cash", currency="EUR"))
    db_session.add(AssetPrice(ticker=fx, date=date(2026, 1, 1), price=RATE, currency="EUR", source="yfinance"))
    await db_session.flush()
    return fx


async def _dashboard_qty(client, pid, ticker):
    r = await client.get("/api/dashboard/holdings", params={"portfolio_id": pid})
    return next((p["quantity"] for p in r.json() if p["ticker"] == ticker), None)


async def _broker_qty(client, pid, broker, ticker):
    r = await client.get("/api/brokers/summary", params={"portfolio_id": pid})
    data = next(x for x in r.json() if x["name"] == broker.name)
    return next((p["quantity"] for p in data["positions"] if p["ticker"] == ticker), None)


@pytest.mark.asyncio
async def test_fee_linked_to_a_share_sale_does_not_reduce_the_forex_position(client, db_session):
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    fx = await _forex(db_session, s)
    fx_buy = _trade(pid, b, fx, 1000.0, 1.0, d=date(2026, 2, 1))
    fx_buy["operation"] = None
    assert (await client.post("/api/transactions/", json=fx_buy)).status_code == 201
    await _sale_with_fees(client, db_session, s, pid, b, share)
    assert await _dashboard_qty(client, pid, fx) == pytest.approx(1000.0)
    assert await _broker_qty(client, pid, b, fx) == pytest.approx(1000.0)


@pytest.mark.asyncio
async def test_fee_linked_to_a_forex_trade_still_reduces_the_position(client, db_session):
    s = id(db_session)
    pid, (b,), _ = await _setup(db_session, s)
    fx = await _forex(db_session, s)
    r = await client.post("/api/transactions/", json=_trade(
        pid, b, fx, 1000.0, 1.0, d=date(2026, 2, 1), operation="Achat", fees=[(_fee("COURTAGE.USD", s), 2.0)]))
    assert r.status_code == 201, r.text
    assert await _dashboard_qty(client, pid, fx) == pytest.approx(998.0)
    assert await _broker_qty(client, pid, b, fx) == pytest.approx(998.0)


@pytest.mark.asyncio
async def test_dashboard_matches_forex_fees_and_residues_per_broker(client, db_session):
    """A USD tax withheld at broker 0 must not reduce broker 1's USD position, and a small
    negative residue at broker 0 must not offset it either."""
    s = id(db_session)
    pid, (b0, b1), _ = await _setup(db_session, s, n_brokers=2)
    fx = await _forex(db_session, s)
    for broker, qty in ((b0, 10.0), (b0, -10.01), (b1, 500.0)):
        body = _trade(pid, broker, fx, qty, 1.0, d=date(2026, 2, 1))
        body["operation"] = None
        assert (await client.post("/api/transactions/", json=body)).status_code == 201
    db_session.add(Transaction(
        portfolio_id=pid, account_id=b0.id, date=date(2026, 2, 2), type="Frais", ticker=_fee("COURTAGE.USD", s),
        currency="USD", exchange_rate=RATE, quantity=-1, unit_price=30.0, unit_price_eur=27.0,
        total_amount=-30.0, total_amount_eur=-27.0,
    ))
    await db_session.flush()
    assert await _dashboard_qty(client, pid, fx) == pytest.approx(500.0)


# ── Broker default fee lines ──────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_broker_default_fee_lines_setting(client, db_session):
    s = id(db_session)
    _, (b,), share = await _setup(db_session, s)
    url = f"/api/brokers/{b.id}/default-fees"
    r = await client.put(url, json={"default_fee_tickers": [_fee("COURTAGE.USD", s), _fee("BOURSE.USD", s)]})
    assert r.status_code == 200
    assert r.json()["default_fee_tickers"] == [_fee("COURTAGE.USD", s), _fee("BOURSE.USD", s)]
    r = await client.put(url, json={"default_fee_tickers": [share, "FRAIS.NOPE"]})
    assert r.status_code == 400
    assert r.json()["detail"]["params"] == {"tickers": f"{share}, FRAIS.NOPE"}
    r = await client.put(url, json={"default_fee_tickers": []})
    assert r.status_code == 200 and r.json()["default_fee_tickers"] is None


@pytest.mark.asyncio
async def test_usd_fee_without_a_usd_balance_chain_leaves_balance_currency_empty(client, db_session):
    """A USD fee on an account whose USD chain was never seeded gets a EUR running balance
    but no USD one, like any other USD row there."""
    s = id(db_session)
    pid, (b,), share = await _setup(db_session, s)
    seed = (await db_session.execute(select(Transaction).where(Transaction.portfolio_id == pid))).scalar_one()
    seed.balance_currency = None
    await db_session.flush()
    r = await client.post("/api/transactions/", json=_trade(pid, b, share, 1, 10.0, fees=[(_fee("COURTAGE.USD", s), 1.0)]))
    assert r.status_code == 201
    (fee,) = await _linked(db_session, r.json()["id"])
    assert fee.balance_eur is not None and fee.balance_currency is None
