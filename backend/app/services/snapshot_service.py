# SPDX-License-Identifier: AGPL-3.0-or-later
from datetime import date
from typing import Optional, Sequence

from sqlalchemy import and_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.pool import Pool
from app.models.snapshot import DailySnapshot, DailyPoolSnapshot, MonthlySnapshot, MonthlyPoolSnapshot
from app.models.transaction import Transaction
from app.services.cash_service import cash_eur_at, cash_ticker_clause
from app.services.valuation_service import load_pool_values


def dedupe_snapshots_by_date(snapshots: Sequence[DailySnapshot]) -> list[DailySnapshot]:
    """Collapses same-day duplicate DailySnapshot rows (a portfolio can accumulate more than
    one snapshot per date — e.g. a recompute after a backfilled transaction) down to one per
    date, keeping the highest id (assumed to be the most recently computed), sorted ascending
    by date."""
    seen: dict[date, DailySnapshot] = {}
    for snap in snapshots:
        if snap.date not in seen or snap.id > seen[snap.date].id:
            seen[snap.date] = snap
    return sorted(seen.values(), key=lambda s: s.date)


async def list_daily_snapshots(
    db: AsyncSession, portfolio_id: int,
    date_from: Optional[date] = None, date_to: Optional[date] = None,
) -> Sequence[DailySnapshot]:
    """A portfolio's daily snapshots within the optional date bounds, newest first."""
    stmt = select(DailySnapshot).where(DailySnapshot.portfolio_id == portfolio_id)
    if date_from:
        stmt = stmt.where(DailySnapshot.date >= date_from)
    if date_to:
        stmt = stmt.where(DailySnapshot.date <= date_to)
    stmt = stmt.order_by(DailySnapshot.date.desc())
    result = await db.execute(stmt)
    return result.scalars().all()


async def list_monthly_snapshots(db: AsyncSession, portfolio_id: int) -> Sequence[MonthlySnapshot]:
    """A portfolio's monthly snapshots, newest first."""
    result = await db.execute(
        select(MonthlySnapshot)
        .where(MonthlySnapshot.portfolio_id == portfolio_id)
        .order_by(MonthlySnapshot.date.desc())
    )
    return result.scalars().all()


async def load_daily_snapshots_with_pools(
    db: AsyncSession, portfolio_id: int, date_from: Optional[date] = None,
) -> tuple[dict[int, Pool], list[DailySnapshot]]:
    """The portfolio's active pools by id, and its non-empty daily snapshots (pool snapshots
    eagerly loaded) deduplicated to one per date, ascending — the data behind the per-pool
    chart. Pools are queried first, then snapshots."""
    pools_result = await db.execute(
        select(Pool).where(Pool.portfolio_id == portfolio_id, Pool.is_active == True)  # noqa: E712
    )
    pools = {p.id: p for p in pools_result.scalars().all()}

    stmt = (
        select(DailySnapshot)
        .where(DailySnapshot.portfolio_id == portfolio_id, DailySnapshot.total_eur > 0)
        .options(selectinload(DailySnapshot.pool_snapshots))
        .order_by(DailySnapshot.date.asc())
    )
    if date_from:
        stmt = stmt.where(DailySnapshot.date >= date_from)
    result = await db.execute(stmt)
    return pools, dedupe_snapshots_by_date(result.scalars().all())


def portfolio_value(snapshot: DailySnapshot) -> float:
    """The whole portfolio's value that day, the base of every performance figure (IRR, TWRR):
    invested (pools) plus cash. A snapshot whose cash isn't computed yet counts none."""
    return snapshot.total_eur + (snapshot.cash_eur or 0.0)


async def compute_daily_snapshot(db: AsyncSession, portfolio_id: int, snap_date: date) -> DailySnapshot:
    """
    Computes portfolio value on snap_date by replaying transactions to get
    current positions, then pricing each position with the closest known price.
    """
    pools, pool_values = await load_pool_values(db, portfolio_id, as_of=snap_date)

    total = sum(pool_values.values())
    # Use dict lookup to avoid zip ordering issues
    offensive = sum(pool_values[p.id] for p in pools if p.strategy == "Offensive")
    defensive = sum(pool_values[p.id] for p in pools if p.strategy == "Defensive")
    cash = await cash_eur_at(db, portfolio_id, snap_date)

    # Upsert daily snapshot
    stmt = insert(DailySnapshot).values(
        portfolio_id=portfolio_id, date=snap_date, total_eur=total,
        offensive_eur=offensive, defensive_eur=defensive, cash_eur=cash,
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_daily_snapshot",
        set_={"total_eur": total, "offensive_eur": offensive, "defensive_eur": defensive, "cash_eur": cash},
    )
    await db.execute(stmt)

    # Re-fetch to get id
    snap = await db.execute(
        select(DailySnapshot).where(
            DailySnapshot.portfolio_id == portfolio_id, DailySnapshot.date == snap_date
        )
    )
    snapshot = snap.scalar_one()

    # Replace pool snapshots (delete + re-insert to avoid stale duplicates)
    from sqlalchemy import delete as sa_delete
    await db.execute(
        sa_delete(DailyPoolSnapshot).where(DailyPoolSnapshot.daily_snapshot_id == snapshot.id)
    )
    for pool_id, value in pool_values.items():
        db.add(DailyPoolSnapshot(daily_snapshot_id=snapshot.id, pool_id=pool_id, value_eur=value))

    # Flush immediately so the next iteration within the same session sees
    # the updated pool snapshots (avoids stale 0-values on bank holidays).
    await db.flush()

    return snapshot


async def backfill_snapshot_cash(db: AsyncSession) -> int:
    """Fills cash_eur on every daily snapshot that has none (snapshots computed before the
    column existed), touching nothing else. Idempotent: run at each backend startup by
    fill_missing_snapshots, it finds nothing left to do once the history is filled. Returns
    the number of snapshots filled."""
    result = await db.execute(
        select(DailySnapshot).where(DailySnapshot.cash_eur.is_(None))
        .order_by(DailySnapshot.portfolio_id, DailySnapshot.date)
    )
    snapshots = result.scalars().all()
    for snapshot in snapshots:
        snapshot.cash_eur = await cash_eur_at(db, snapshot.portfolio_id, snapshot.date)
    await db.flush()
    return len(snapshots)


async def _previous_month_state(
    db: AsyncSession, portfolio_id: int, snap_date: date
) -> tuple[date, float, float]:
    """(date, performance index, whole-portfolio value) at the previous monthly snapshot,
    or the starting point (2000-01-01, 100, 0) when there is none."""
    prev_result = await db.execute(
        select(MonthlySnapshot)
        .where(MonthlySnapshot.portfolio_id == portfolio_id, MonthlySnapshot.date < snap_date)
        .order_by(MonthlySnapshot.date.desc())
        .limit(1)
    )
    prev = prev_result.scalar_one_or_none()

    prev_date = prev.date if prev else date(2000, 1, 1)
    prev_index = prev.performance_index if prev else 100.0
    # The whole portfolio's value at the previous month end (pools + cash), read from that
    # day's daily snapshot; the monthly row itself stores the invested value only.
    prev_value = 0.0
    if prev:
        prev_daily = (await db.execute(
            select(DailySnapshot).where(
                DailySnapshot.portfolio_id == portfolio_id, DailySnapshot.date == prev.date
            )
        )).scalar_one_or_none()
        prev_value = portfolio_value(prev_daily) if prev_daily else prev.total_eur
    return prev_date, prev_index, prev_value


async def _period_contributions(
    db: AsyncSession, portfolio_id: int, prev_date: date, snap_date: date
) -> float:
    """Sum of LIQUIDITE.* "Actif" transactions in (prev_date, snap_date], in EUR."""
    contrib_result = await db.execute(
        select(Transaction)
        .where(
            and_(
                Transaction.portfolio_id == portfolio_id,
                cash_ticker_clause(Transaction.ticker),
                Transaction.type == "Actif",
                Transaction.date > prev_date,
                Transaction.date <= snap_date,
            )
        )
    )
    return sum(t.total_amount_eur for t in contrib_result.scalars().all())


async def _upsert_monthly_snapshot(
    db: AsyncSession,
    portfolio_id: int,
    snap_date: date,
    daily_snap: DailySnapshot,
    contributions: float,
    perf_pct: float,
    perf_index: float,
) -> MonthlySnapshot:
    """Inserts or updates the (portfolio, snap_date) monthly row and returns it."""
    total = daily_snap.total_eur
    stmt = insert(MonthlySnapshot).values(
        portfolio_id=portfolio_id,
        date=snap_date,
        total_eur=total,
        offensive_eur=daily_snap.offensive_eur,
        defensive_eur=daily_snap.defensive_eur,
        contributions_eur=contributions,
        performance_pct=perf_pct,
        performance_index=perf_index,
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_monthly_snapshot",
        set_={
            "total_eur": total,
            "offensive_eur": daily_snap.offensive_eur,
            "defensive_eur": daily_snap.defensive_eur,
            "contributions_eur": contributions,
            "performance_pct": perf_pct,
            "performance_index": perf_index,
        },
    )
    await db.execute(stmt)

    result = await db.execute(
        select(MonthlySnapshot).where(
            MonthlySnapshot.portfolio_id == portfolio_id, MonthlySnapshot.date == snap_date
        )
    )
    return result.scalar_one()


async def _copy_pool_snapshots(db: AsyncSession, daily_snap: DailySnapshot, monthly: MonthlySnapshot) -> None:
    """Replaces the monthly row's MonthlyPoolSnapshot entries with the daily snapshot's
    DailyPoolSnapshot ones."""
    pool_snap_result = await db.execute(
        select(DailyPoolSnapshot)
        .where(DailyPoolSnapshot.daily_snapshot_id == daily_snap.id)
    )
    pool_snaps = pool_snap_result.scalars().all()

    from sqlalchemy import delete as sa_delete
    await db.execute(
        sa_delete(MonthlyPoolSnapshot).where(MonthlyPoolSnapshot.monthly_snapshot_id == monthly.id)
    )
    for ps in pool_snaps:
        db.add(MonthlyPoolSnapshot(
            monthly_snapshot_id=monthly.id,
            pool_id=ps.pool_id,
            value_eur=ps.value_eur,
        ))
    await db.flush()


async def compute_monthly_snapshot(db: AsyncSession, portfolio_id: int, snap_date: date) -> MonthlySnapshot:
    """
    Computes monthly performance snapshot.
    Contributions = LIQUIDITE.* "Actif" transactions (every currency) since last snapshot.
    """
    prev_date, prev_index, prev_value = await _previous_month_state(db, portfolio_id, snap_date)

    # Get daily snapshot for snap_date (must exist)
    daily = await db.execute(
        select(DailySnapshot).where(
            DailySnapshot.portfolio_id == portfolio_id, DailySnapshot.date == snap_date
        )
    )
    daily_snap = daily.scalar_one_or_none()
    if not daily_snap:
        raise ValueError(f"No daily snapshot for user {portfolio_id} on {snap_date}")

    value = portfolio_value(daily_snap)
    contributions = await _period_contributions(db, portfolio_id, prev_date, snap_date)

    # Performance% = ((value - contributions) / prev_value - 1) * 100, value = pools + cash:
    # contributions are deposits into the portfolio, so the value must include the cash.
    if prev_value != 0:
        perf_pct = ((value - contributions) / prev_value - 1) * 100
    else:
        perf_pct = 0.0

    perf_index = prev_index * (1 + perf_pct / 100)

    monthly = await _upsert_monthly_snapshot(
        db, portfolio_id, snap_date, daily_snap, contributions, perf_pct, perf_index
    )
    await _copy_pool_snapshots(db, daily_snap, monthly)
    return monthly


