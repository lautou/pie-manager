# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for POST /api/portfolios/demo — the fictional demo-portfolio generator.
"""
from datetime import date as date_cls

from sqlalchemy import select

from tests.helpers import wallet_balance
from app.models.broker import Broker
from app.models.portfolio_account import PortfolioAccount
from app.models.pool import Pool, PoolProduct
from app.models.product import Product
from app.models.price import AssetPrice
from app.models.transaction import Transaction

# Schedules matching this app's own real shapes (confirmed against real brokers this session):
# Degiro-style single flat fee applied regardless of trade amount, and IBKR-style tiered
# schedule (a small amount must skip past the first tier to exercise the loop-continue branch).
FLAT_SCHEDULE = [{"type": "flat", "up_to": None, "value": 3.0}]
TIERED_SCHEDULE = [
    {"type": "flat", "up_to": 100, "value": 1.25},
    {"type": "percent", "up_to": 10_000, "value": 0.00015},
    {"type": "flat", "up_to": None, "value": 29.0},
]


async def _seed_broker_and_products(db_session, commission_schedule=None):
    broker = Broker(name="DemoBroker", currency="EUR", is_cto=True,
                     commission_schedule=commission_schedule)
    db_session.add(broker)
    await db_session.flush()

    etf = Product(ticker="DEMO.ETF", name="Demo ETF", category="Actif",
                   instrument_type="ETF", currency="EUR")
    gold = Product(ticker="DEMO.GOLD", name="Demo Gold", category="Actif",
                    instrument_type="Or physique", currency="EUR")
    # A 3rd, non-ETF/non-gold example so the "regular asset, no sell" branch (only the ETF
    # is the designated with_sell asset) gets real coverage too, not just the two special cases.
    action = Product(ticker="DEMO.ACTION", name="Demo Action", category="Actif",
                      instrument_type="Action", currency="EUR")
    db_session.add_all([etf, gold, action])
    await db_session.flush()
    db_session.add(AssetPrice(ticker="DEMO.ETF", date=date_cls(2026, 1, 1), price=50.0, currency="EUR"))
    await db_session.flush()
    await db_session.commit()
    return broker


async def _demo_id(client):
    r = await client.post("/api/portfolios/demo")
    assert r.status_code == 201
    return r.json()["id"]


async def _brokers(db_session):
    return (await db_session.execute(select(Broker).order_by(Broker.id))).scalars().all()


async def _transactions(db_session, pid, ticker=None, operation=None):
    """The demo portfolio's transactions, optionally of one ticker and one operation."""
    stmt = select(Transaction).where(Transaction.portfolio_id == pid)
    if ticker:
        stmt = stmt.where(Transaction.ticker == ticker)
    if operation:
        stmt = stmt.where(Transaction.operation == operation)
    return (await db_session.execute(stmt)).scalars().all()


async def _tickers(db_session, pid):
    return {t.ticker for t in await _transactions(db_session, pid)}


async def test_demo_portfolio_empty_install(client, db_session):
    """No broker, no investment product: the demo brings its own broker and example tickers,
    so a fresh install's demo has transactions, not an empty portfolio. A second demo reuses
    that broker."""
    pid = await _demo_id(client)

    brokers = await _brokers(db_session)
    assert [(b.name, b.is_cto) for b in brokers] == [("Courtier Démo", True)]
    assert await _tickers(db_session, pid) == {"LIQUIDITE.EURO", "FRAIS.COURTAGE.EUR", "IWDA.AS", "AIR.PA"}
    examples = (await db_session.execute(
        select(Product).where(Product.ticker.in_(["IWDA.AS", "AIR.PA"])).order_by(Product.ticker)
    )).scalars().all()
    assert [(p.ticker, p.instrument_type, p.currency) for p in examples] == [
        ("AIR.PA", "Action", "EUR"), ("IWDA.AS", "ETF", "EUR"),
    ]
    assert 0 < await wallet_balance(db_session, pid, brokers[0].id) < 10_000.0

    await _demo_id(client)
    assert len(await _brokers(db_session)) == 1


async def test_demo_portfolio_existing_broker_empty_catalogue(client, db_session):
    """A broker but no investment product: the example tickers go on that broker."""
    broker = Broker(name="OwnBroker", currency="EUR")
    db_session.add(broker)
    await db_session.commit()

    pid = await _demo_id(client)

    assert [b.name for b in await _brokers(db_session)] == ["OwnBroker"]
    assert {"IWDA.AS", "AIR.PA"} <= await _tickers(db_session, pid)


async def test_demo_portfolio_existing_products_no_broker(client, db_session):
    """Investment products but no broker: the demo broker carries the catalogue's own
    examples, and no example ticker is added."""
    db_session.add(Product(ticker="OWN.ETF", name="Own ETF", category="Actif", instrument_type="ETF", currency="EUR"))
    await db_session.commit()

    pid = await _demo_id(client)

    assert "OWN.ETF" in await _tickers(db_session, pid)
    assert (await db_session.execute(
        select(Product).where(Product.ticker.in_(["IWDA.AS", "AIR.PA"]))
    )).scalars().all() == []


async def test_demo_portfolio_picks_eur_products_only(client, db_session):
    """The demo trades at exchange_rate 1.0: a USD product picked as an example would be
    valued as if a dollar were a euro. The first ETF by ticker is in USD here: skipped for the
    EUR one; an instrument type with only a USD product gets no example."""
    db_session.add_all([
        Product(ticker="AAA.USD", name="USD ETF", category="Actif", instrument_type="ETF", currency="USD"),
        Product(ticker="ZZZ.EUR", name="EUR ETF", category="Actif", instrument_type="ETF", currency="EUR"),
        Product(ticker="BOND.USD", name="USD bond", category="Actif", instrument_type="Obligation", currency="USD"),
    ])
    await db_session.commit()

    pid = await _demo_id(client)

    tickers = await _tickers(db_session, pid)
    assert "ZZZ.EUR" in tickers
    assert not tickers & {"AAA.USD", "BOND.USD"}


async def test_demo_portfolio_deposit_has_no_operation(client, db_session):
    """A demo deposit is recorded like a manual one: no Achat/Vente operation on cash."""
    await _seed_broker_and_products(db_session)
    pid = await _demo_id(client)
    deposits = await _transactions(db_session, pid, ticker="LIQUIDITE.EURO")
    assert deposits and all(t.operation is None for t in deposits)


async def test_demo_portfolio_links_all_brokers_and_pools(client, db_session):
    broker = await _seed_broker_and_products(db_session)

    pid = await _demo_id(client)

    links = (await db_session.execute(
        select(PortfolioAccount).where(PortfolioAccount.portfolio_id == pid)
    )).scalars().all()
    assert len(links) == 1
    assert links[0].broker_id == broker.id

    pools = (await db_session.execute(select(Pool).where(Pool.portfolio_id == pid))).scalars().all()
    strategies = {p.strategy for p in pools}
    assert strategies == {"Offensive", "Defensive"}


async def test_demo_portfolio_seeds_cash_and_example_products(client, db_session):
    broker = await _seed_broker_and_products(db_session)

    pid = await _demo_id(client)

    cash = await wallet_balance(db_session, pid, broker.id)
    assert cash < 10_000.0
    assert cash > 0  # purchases must not overdraw the demo deposit

    # LIQUIDITE.EURO and FRAIS.COURTAGE.EUR auto-created since this install had neither.
    for ticker in ("LIQUIDITE.EURO", "FRAIS.COURTAGE.EUR"):
        assert (await db_session.execute(
            select(Product).where(Product.ticker == ticker)
        )).scalar_one_or_none() is not None

    # Both example products got linked into a pool.
    tickers = {pp.ticker for pp in (await db_session.execute(
        select(PoolProduct).join(Pool).where(Pool.portfolio_id == pid)
    )).scalars().all()}
    assert tickers == {"DEMO.ETF", "DEMO.GOLD", "DEMO.ACTION"}


async def test_demo_portfolio_seeds_two_buys_per_asset_and_one_sell(client, db_session):
    """A single buy would make CUMP trivially equal to that one price — this asserts the
    richer sample (2 buys at different prices/dates, plus a partial sell on the ETF) is
    actually there, not just "some transactions exist"."""
    await _seed_broker_and_products(db_session)

    pid = await _demo_id(client)

    etf_buys = await _transactions(db_session, pid, "DEMO.ETF", "Achat")
    assert len(etf_buys) == 2
    assert etf_buys[0].unit_price != etf_buys[1].unit_price  # distinct prices → real CUMP averaging
    assert etf_buys[0].date != etf_buys[1].date

    etf_sells = await _transactions(db_session, pid, "DEMO.ETF", "Vente")
    assert len(etf_sells) == 1
    assert etf_sells[0].quantity > 0  # Sell convention: quantity > 0

    gold_buys = await _transactions(db_session, pid, "DEMO.GOLD", "Achat")
    assert len(gold_buys) == 2
    # Or physique never sells in this seed (kept simple — only the ETF demonstrates realized PV).
    assert await _transactions(db_session, pid, "DEMO.GOLD", "Vente") == []

    # A regular (non-ETF, non-gold) asset: 2 buys, no sell — the "with_sell=False, not
    # Or physique" branch.
    action_buys = await _transactions(db_session, pid, "DEMO.ACTION", "Achat")
    assert len(action_buys) == 2
    assert await _transactions(db_session, pid, "DEMO.ACTION", "Vente") == []


async def test_demo_portfolio_creates_linked_courtage_fees_from_real_schedule(client, db_session):
    """Every buy/sell gets a linked courtage Frais transaction sized from the broker's own
    real commission_schedule — a demo isn't exempt from looking realistic."""
    await _seed_broker_and_products(db_session, commission_schedule=FLAT_SCHEDULE)

    pid = await _demo_id(client)

    fee_txs = await _transactions(db_session, pid, "FRAIS.COURTAGE.EUR")
    # 2 buys + 1 sell (ETF, the with_sell asset) + 2 buys (gold) + 2 buys (action) = 7 trades.
    assert len(fee_txs) == 7
    assert all(tx.total_amount_eur == -3.0 for tx in fee_txs)
    assert all(tx.linked_transaction_id is not None for tx in fee_txs)


async def test_demo_portfolio_tiered_commission_schedule(client, db_session):
    """A trade amount past the first tier's `up_to` must fall through to the next tier —
    exercises the schedule's loop-continue branch, not just a single-tier match."""
    await _seed_broker_and_products(db_session, commission_schedule=TIERED_SCHEDULE)

    pid = await _demo_id(client)

    fee_txs = await _transactions(db_session, pid, "FRAIS.COURTAGE.EUR")
    assert len(fee_txs) == 7
    # Every seeded trade here is well above the 100€ first tier's cap, so all fall through to
    # the 0.015% percent tier — never the first tier's flat 1.25€ value.
    assert all(tx.total_amount_eur != -1.25 for tx in fee_txs)


async def test_demo_portfolio_no_fee_transactions_without_a_schedule(client, db_session):
    """A broker with no commission_schedule (e.g. this install's real BNP Paribas/Revolut)
    must not get fabricated fee transactions — _estimate_commission returns 0."""
    await _seed_broker_and_products(db_session, commission_schedule=None)

    pid = await _demo_id(client)

    fee_txs = await _transactions(db_session, pid, "FRAIS.COURTAGE.EUR")
    assert fee_txs == []


async def test_demo_portfolio_or_physique_convention(client, db_session):
    """Or physique: quantity always -1 per lot, unit_price carries each lot's total value."""
    await _seed_broker_and_products(db_session)

    pid = await _demo_id(client)

    txs = await _transactions(db_session, pid, "DEMO.GOLD")
    assert len(txs) == 2
    assert all(tx.quantity == -1.0 for tx in txs)
    assert {tx.unit_price for tx in txs} == {500.0, 350.0}


async def test_demo_portfolio_reruns_with_unique_name(client, db_session):
    await _seed_broker_and_products(db_session)

    first = await client.post("/api/portfolios/demo")
    second = await client.post("/api/portfolios/demo")

    assert first.json()["name"] == "Démo"
    assert second.json()["name"] == "Démo (2)"
