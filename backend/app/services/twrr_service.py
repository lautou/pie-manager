# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from bisect import bisect_left
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select, or_, text
from datetime import date
from collections import defaultdict

from app.models import Pool, AssetPrice
from app.models.snapshot import DailySnapshot, DailyPoolSnapshot
from app.models.transaction import Transaction
from app.models.product import Product
from app.services.cash_service import cash_ticker_clause, forex_ticker_clause
from app.services.price_service import to_eur, held_quantity, position_value_eur, get_spot_rates
from app.services.snapshot_service import dedupe_snapshots_by_date, portfolio_value



def compute_twrr(
    value_series: list[tuple[date, float]],
    flows: dict[date, float],
) -> list[dict]:
    """
    Pure TWRR computation, shared by the snapshots and analytics endpoints and
    fetch_pool_twrr_data.

    value_series: [(date, end-of-day value)] sorted ascending.
    flows: {date: external_flow} — positive = capital inflow to the portfolio/pool.

    r_t = V_t / (V_{t-1} + F_t)  [days with flow]
    r_t = V_t / V_{t-1}           [days without flow]

    Index starts at 100 on the first day with a positive value.
    """
    result: list[dict] = []
    index = 100.0
    prev_v: float | None = None
    for dt, v in value_series:
        if prev_v is None or prev_v <= 0:
            if v > 0:
                result.append({"date": dt.isoformat(), "index": round(index, 2)})
                prev_v = v
            continue
        f = flows.get(dt, 0.0)
        denom = prev_v + f
        if denom > 0 and v >= 0:
            index *= v / denom
        result.append({"date": dt.isoformat(), "index": round(index, 2)})
        prev_v = v
    return result


async def _active_pools(db: AsyncSession, portfolio_id: int) -> dict[int, Pool]:
    """{pool_id: Pool} of the portfolio's active pools."""
    pools_q = await db.execute(
        select(Pool).where(Pool.portfolio_id == portfolio_id, Pool.is_active == True)  # noqa: E712
    )
    return {p.id: p for p in pools_q.scalars().all()}


async def _pool_daily_values(db: AsyncSession, portfolio_id: int) -> dict[date, dict[int, float]]:
    """{date: {pool_id: value_eur}} from the daily pool snapshots of days with a positive total."""
    pool_snaps_q = await db.execute(
        select(DailySnapshot.date, DailyPoolSnapshot.pool_id, DailyPoolSnapshot.value_eur)
        .join(DailyPoolSnapshot, DailyPoolSnapshot.daily_snapshot_id == DailySnapshot.id)
        .where(DailySnapshot.portfolio_id == portfolio_id, DailySnapshot.total_eur > 0)
        .order_by(DailySnapshot.date)
    )
    pool_daily: dict[date, dict[int, float]] = {}
    for row in pool_snaps_q.all():
        pool_daily.setdefault(row.date, {})
        pool_daily[row.date][row.pool_id] = row.value_eur
    return pool_daily


async def _pool_tx_rows(db: AsyncSession, portfolio_id: int) -> list:
    """Net Actif transaction amount per (date, pool, strategy, instrument_type), cash excluded."""
    # Performance: raw SQL intentionnel — 4-table JOIN with GROUP BY across
    # transactions, pool_products, pools, and products. The ORM equivalent
    # would require multiple subqueries or explicit join chaining that is
    # harder to read and offers no correctness benefit over this flat SQL.
    tx_pool_q = await db.execute(text("""
        SELECT t.date, pl.id AS pool_id, pl.strategy, pr.instrument_type,
               SUM(t.total_amount_eur) AS net_tx
        FROM transactions t
        JOIN pool_products pp ON pp.ticker = t.ticker
        JOIN pools pl ON pl.id = pp.pool_id
        JOIN products pr ON pr.ticker = t.ticker
        WHERE pl.portfolio_id = :uid AND t.portfolio_id = pl.portfolio_id
          AND t.ticker NOT LIKE 'LIQUIDITE.%'
          AND t.type = 'Actif'
        GROUP BY t.date, pl.id, pl.strategy, pr.instrument_type
    """), {"uid": portfolio_id})
    return tx_pool_q.all()


def _accumulate_pool_flows(
    rows,
) -> tuple[dict[int, dict[date, float]], dict[date, float], dict[date, float]]:
    """Pure: (pool_flows, strat_flows_off, strat_flows_def) from the pool transaction rows. A
    pool's inflow is the opposite of its net amount (a buy is negative), except for a Cash
    instrument (forex position), whose sign is inverted. A non-Offensive strategy counts as
    Defensive."""
    pool_flows: dict[int, dict[date, float]] = {}
    strat_flows_off: dict[date, float] = {}
    strat_flows_def: dict[date, float] = {}
    for row in rows:
        pid, dt, net_tx, strat, itype = (
            row.pool_id, row.date, row.net_tx or 0.0, row.strategy, row.instrument_type
        )
        flow = net_tx if itype == "Cash" else -net_tx
        pool_flows.setdefault(pid, {})[dt] = (
            pool_flows.get(pid, {}).get(dt, 0.0) + flow
        )
        if strat == "Offensive":
            strat_flows_off[dt] = strat_flows_off.get(dt, 0.0) + flow
        else:
            strat_flows_def[dt] = strat_flows_def.get(dt, 0.0) + flow
    return pool_flows, strat_flows_off, strat_flows_def


async def fetch_pool_twrr_data(
    db: AsyncSession,
    portfolio_id: int,
    daily_list: list,
    snapshot_date_set: set,
    remap_flows,
) -> dict:
    """
    Fetches and computes TWRR data for pools (total, offensive, defensive, per-pool).

    Returns a dict with keys:
      - pools: {pool_id: Pool}
      - pool_daily: {date: {pool_id: value_eur}}
      - pool_flows: {pool_id: {date: float}}
      - strat_flows_off: {date: float}
      - strat_flows_def: {date: float}
    """
    pools = await _active_pools(db, portfolio_id)
    pool_daily = await _pool_daily_values(db, portfolio_id)
    pool_flows, strat_flows_off, strat_flows_def = _accumulate_pool_flows(
        await _pool_tx_rows(db, portfolio_id)
    )

    pool_flows = {pid: remap_flows(f) for pid, f in pool_flows.items()}
    strat_flows_off = remap_flows(strat_flows_off)
    strat_flows_def = remap_flows(strat_flows_def)

    return {
        "pools": pools,
        "pool_daily": pool_daily,
        "pool_flows": pool_flows,
        "strat_flows_off": strat_flows_off,
        "strat_flows_def": strat_flows_def,
    }


def _position_filters(portfolio_id: int) -> tuple:
    """A portfolio's Actif rows on non-cash, non-fee products (per-position TWRR scope)."""
    return (
        Transaction.portfolio_id == portfolio_id,
        ~cash_ticker_clause(Transaction.ticker),
        Transaction.type == "Actif",
        Product.category != "Frais",
        or_(Product.instrument_type != "Cash", Product.instrument_type.is_(None)),
    )


async def _load_position_tickers(db: AsyncSession, portfolio_id: int) -> list[tuple]:
    """[(ticker, instrument_type, product_name)] of every position, sorted by ticker."""
    pos_tickers_q = await db.execute(
        select(Transaction.ticker, Product.instrument_type, Product.name.label("product_name"))
        .join(Product, Transaction.ticker == Product.ticker)
        .where(*_position_filters(portfolio_id))
        .distinct()
        .order_by(Transaction.ticker)
    )
    return [(r.ticker, r.instrument_type, r.product_name) for r in pos_tickers_q.all()]


async def _load_position_transactions(
    db: AsyncSession, portfolio_id: int
) -> tuple[dict[str, list], dict[str, dict[date, float]]]:
    """Per ticker: its transactions in date order, and its raw daily flows (-total_amount_eur)."""
    all_tx_q = await db.execute(
        select(
            Transaction.date,
            Transaction.ticker,
            Transaction.quantity,
            Transaction.total_amount_eur,
            Product.instrument_type,
        )
        .join(Product, Transaction.ticker == Product.ticker)
        .where(*_position_filters(portfolio_id))
        .order_by(Transaction.ticker, Transaction.date)
    )

    tx_by_ticker: dict[str, list] = defaultdict(list)
    pos_raw_flows: dict[str, dict[date, float]] = defaultdict(dict)
    for row in all_tx_q.all():
        tx_by_ticker[row.ticker].append((row.date, row.quantity, row.total_amount_eur, row.instrument_type))
        f = -(row.total_amount_eur or 0.0)
        d = row.date
        pos_raw_flows[row.ticker][d] = pos_raw_flows[row.ticker].get(d, 0.0) + f
    return tx_by_ticker, pos_raw_flows


async def _load_price_history(db: AsyncSession, tickers: list[str]) -> dict[str, list]:
    """Per ticker: its [(date, price, currency)] in date order."""
    prices_q = await db.execute(
        select(
            AssetPrice.ticker,
            AssetPrice.date,
            AssetPrice.price,
            AssetPrice.currency,
        )
        .where(AssetPrice.ticker.in_(tickers))
        .order_by(AssetPrice.ticker, AssetPrice.date)
    )
    prices_by_ticker: dict[str, list] = defaultdict(list)
    for row in prices_q.all():
        prices_by_ticker[row.ticker].append((row.date, row.price, row.currency))
    return prices_by_ticker


def _position_value_series(
    txs: list,
    prices: list,
    instrument_type,
    all_dates: list[date],
    spot_rates: dict[str, float],
) -> list[tuple[date, float]]:
    """One position's positive EUR value on each date, walking its transactions and prices.
    `prices` is never empty: the caller skips a ticker with no price."""
    value_series: list[tuple[date, float]] = []
    cum_raw_qty = 0.0
    tx_idx = 0
    price_idx = 0

    for snap_dt in all_dates:
        while tx_idx < len(txs) and txs[tx_idx][0] <= snap_dt:
            cum_raw_qty += txs[tx_idx][1]
            tx_idx += 1
        while price_idx < len(prices) - 1 and prices[price_idx + 1][0] <= snap_dt:
            price_idx += 1
        if prices[price_idx][0] > snap_dt:
            continue
        raw_price = prices[price_idx][1]
        currency = prices[price_idx][2]
        price = to_eur(raw_price, currency, spot_rates)

        held = held_quantity(cum_raw_qty, instrument_type)
        value = position_value_eur(held, price, instrument_type)

        if value > 0:
            value_series.append((snap_dt, value))
    return value_series


async def fetch_position_twrr_data(
    db: AsyncSession,
    portfolio_id: int,
    all_dates: list[date],
    remap_flows,
) -> dict[str, list[dict]]:
    """
    Fetches and computes per-position TWRR data.

    Returns {product_name: [{date, index}, ...]} for all non-cash positions.
    """
    pos_tickers = await _load_position_tickers(db, portfolio_id)
    if not pos_tickers:
        return {}

    tx_by_ticker, pos_raw_flows = await _load_position_transactions(db, portfolio_id)
    prices_by_ticker = await _load_price_history(db, [t for t, _, _ in pos_tickers])
    spot_rates = await get_spot_rates(db)

    twrr_positions: dict[str, list[dict]] = {}
    for ticker, instrument_type, product_name in pos_tickers:
        txs = tx_by_ticker.get(ticker, [])
        prices = prices_by_ticker.get(ticker, [])
        if not txs or not prices:
            continue

        value_series = _position_value_series(txs, prices, instrument_type, all_dates, spot_rates)
        if not value_series:
            continue

        remapped = remap_flows(pos_raw_flows.get(ticker, {}))
        label = product_name or ticker
        twrr_positions[label] = compute_twrr(value_series, remapped)

    return twrr_positions


def remap_flows(flows: dict[date, float], snapshot_dates: list[date]) -> dict[date, float]:
    """Moves each flow onto the first snapshot date on or after it (a weekend deposit counts on
    the next trading day); a flow after the last snapshot is dropped. snapshot_dates: sorted."""
    remapped: dict[date, float] = {}
    for dt, f in flows.items():
        i = bisect_left(snapshot_dates, dt)
        if i < len(snapshot_dates):
            remapped[snapshot_dates[i]] = remapped.get(snapshot_dates[i], 0.0) + f
    return remapped


async def load_external_flows(db: AsyncSession, portfolio_id: int) -> dict[date, float]:
    """{date: net EUR flow into the portfolio}, positive in: the money that crossed the
    portfolio's boundary that day. Trades, income, fees and taxes stay inside it.

    Summed per day over the LIQUIDITE.* rows (deposits +, withdrawals -, every currency) and
    the forex-position rows (XXXEUR=X Actif, a buy +). A conversion from a wallet into a forex
    position is recorded as a LIQUIDITE withdrawal plus a forex buy of the same EUR amount: both
    sides are inside the portfolio (the position sits in a pool), so they cancel out instead of
    reading as money withdrawn. A forex move with no LIQUIDITE side does change the value
    tracked here, so it counts as a flow."""
    result = await db.execute(
        select(Transaction.date, func.sum(Transaction.total_amount_eur))
        .where(
            Transaction.portfolio_id == portfolio_id,
            or_(cash_ticker_clause(Transaction.ticker), forex_ticker_clause(Transaction.ticker)),
            Transaction.type == "Actif",
        )
        .group_by(Transaction.date)
    )
    return {dt: float(amount or 0.0) for dt, amount in result.all()}


async def load_daily_snapshots(db: AsyncSession, portfolio_id: int) -> list[DailySnapshot]:
    """Every daily snapshot of the portfolio, one per date, ascending."""
    result = await db.execute(
        select(DailySnapshot).where(DailySnapshot.portfolio_id == portfolio_id)
        .order_by(DailySnapshot.date.asc())
    )
    return dedupe_snapshots_by_date(result.scalars().all())


async def portfolio_twrr(db: AsyncSession, portfolio_id: int, snapshots: list[DailySnapshot]) -> list[dict]:
    """TWRR index of the whole portfolio: value = pools + cash (portfolio_value), flows =
    deposits and withdrawals (load_external_flows). Idle cash is part of the portfolio, so a
    deposit not yet invested is neither a gain nor a loss."""
    series = [(s.date, portfolio_value(s)) for s in snapshots if portfolio_value(s) > 0]
    dates = [dt for dt, _ in series]
    flows = remap_flows(await load_external_flows(db, portfolio_id), dates)
    return compute_twrr(series, flows)


async def compute_twrr_report(db: AsyncSession, portfolio_id: int) -> dict:
    """Daily TWRR index series (base 100) for the whole portfolio, the offensive/defensive
    strategies, each pool and each position.

    r_t = V_t / (V_{t-1} + F_t) on a day with external flow F_t, V_t / V_{t-1} otherwise.
    - whole portfolio: portfolio_twrr (pools + cash, deposits and withdrawals);
    - a pool or a strategy: its own value, a buy into it is an inflow (fetch_pool_twrr_data);
    - a position: its value, its own trades as flows (fetch_position_twrr_data).
    """
    snapshots = await load_daily_snapshots(db, portfolio_id)
    # Pools and positions are measured on the days something was invested, as before.
    daily_list = [s for s in snapshots if s.total_eur > 0]
    twrr_total = await portfolio_twrr(db, portfolio_id, snapshots)
    if not daily_list:
        return {"total": twrr_total, "offensive": [], "defensive": [], "pools": {}, "positions": {}}

    all_dates = [s.date for s in daily_list]

    def remap(flows: dict[date, float]) -> dict[date, float]:
        return remap_flows(flows, all_dates)

    pool_data = await fetch_pool_twrr_data(db, portfolio_id, daily_list, set(all_dates), remap)
    pools = pool_data["pools"]
    pool_daily = pool_data["pool_daily"]
    pool_flows = pool_data["pool_flows"]

    off_series = [(s.date, s.offensive_eur or 0.0) for s in daily_list if (s.offensive_eur or 0) > 0]
    def_series = [(s.date, s.defensive_eur or 0.0) for s in daily_list if (s.defensive_eur or 0) > 0]
    twrr_off = compute_twrr(off_series, pool_data["strat_flows_off"])
    twrr_def = compute_twrr(def_series, pool_data["strat_flows_def"])

    twrr_pools: dict[str, list[dict]] = {}
    for pool_id, pool in pools.items():
        series = [(dt, pool_daily.get(dt, {}).get(pool_id, 0.0)) for dt in all_dates]
        series = [(dt, v) for dt, v in series if v > 0 or any(
            pool_daily.get(d2, {}).get(pool_id, 0) > 0 for d2 in all_dates if d2 >= dt
        )]
        if series:
            twrr_pools[pool.name] = compute_twrr(series, pool_flows.get(pool_id, {}))

    twrr_positions = await fetch_position_twrr_data(db, portfolio_id, all_dates, remap)

    return {
        "total": twrr_total,
        "offensive": twrr_off,
        "defensive": twrr_def,
        "pools": twrr_pools,
        "positions": twrr_positions,
    }
