# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Postgres-backed progress/status tracking of the PgQueuer background jobs (issue #66): one
`job_runs` row per execution attempt. See app/models/job_run.py for the schema.

`job_runs` is the sole status store of every periodic/on-demand background task: the sync
tasks' terminal status dict (`to_sync_status_dict`) and `recompute_snapshots_range`'s live
PROGRESS state (`to_task_status_dict`). `recompute_snapshots_range` is the one task whose
`job_runs` row is created by its *caller* (app/api/routers/admin.py) before enqueueing, not by
its own PgQueuer handler — see `get_by_id`/`to_task_status_dict` below and pgq_app.py's
registration for why.

Two API levels: `_start_run`/`record_progress`/`_finish_run` take an explicit `db` session
(directly testable against the real db_session fixture; `record_progress` is public, the
snapshot recompute calls it on its own session); `start_run`/`finish_run`/`get_latest` are
standalone wrappers, awaited from PgQueuer handlers and FastAPI routes, each opening a fresh
engine per call so a run's bookkeeping never shares the caller's session or transaction.
"""

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings
from app.models.job_run import JobRun
from app.utils.datetime_utils import to_utc_iso


async def _start_run(
    db: AsyncSession, task_name: str, trigger: str, pgq_job_id: int | None = None,
) -> int:
    run = JobRun(task_name=task_name, trigger=trigger, pgq_job_id=pgq_job_id, status="running")
    db.add(run)
    await db.commit()
    await db.refresh(run)
    return run.id


async def record_progress(
    db: AsyncSession, run_id: int, current: int, total: int, label: str | None,
) -> None:
    """Records a run's progress on the caller's session (and commits it): the snapshot
    recompute reports each day on the session it computes with, rather than opening an
    engine per day."""
    run = await db.get(JobRun, run_id)
    run.current_step = current
    run.total_steps = total
    run.current_label = label
    await db.commit()


async def _finish_run(
    db: AsyncSession,
    run_id: int,
    status: str,
    total_steps: int = 0,
    succeeded_steps: int = 0,
    failed_items: list | None = None,
    error: str | None = None,
) -> None:
    run = await db.get(JobRun, run_id)
    run.status = status
    # naive UTC: the `finished_at` column is DateTime without a timezone — asyncpg rejects
    # binding a timezone-aware value against it ("can't subtract offset-naive and
    # offset-aware datetimes"), confirmed live against a real Postgres in test_job_runs.py.
    run.finished_at = datetime.now(timezone.utc).replace(tzinfo=None)
    run.total_steps = total_steps
    run.succeeded_steps = succeeded_steps
    run.failed_items = failed_items or []
    run.error = error
    await db.commit()


def _make_session() -> tuple[async_sessionmaker, AsyncEngine]:
    eng = create_async_engine(settings.database_url, echo=False, pool_size=2)
    return async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession), eng


async def start_run(task_name: str, trigger: str, pgq_job_id: int | None = None) -> int:
    Session, eng = _make_session()
    try:
        async with Session() as db:
            return await _start_run(db, task_name, trigger, pgq_job_id=pgq_job_id)
    finally:
        await eng.dispose()


async def get_latest_run(db: AsyncSession, task_name: str) -> JobRun | None:
    """The task's most recent run, read on the caller's session: the sync-status routes use
    their request's session rather than opening an engine per call."""
    result = await db.execute(
        select(JobRun).where(JobRun.task_name == task_name).order_by(JobRun.id.desc()).limit(1)
    )
    return result.scalars().first()


async def get_latest(task_name: str) -> JobRun | None:
    Session, eng = _make_session()
    try:
        async with Session() as db:
            return await get_latest_run(db, task_name)
    finally:
        await eng.dispose()


async def get_by_id(run_id: int) -> JobRun | None:
    Session, eng = _make_session()
    try:
        async with Session() as db:
            return await db.get(JobRun, run_id)
    finally:
        await eng.dispose()


def to_task_status_dict(run: JobRun | None) -> dict:
    """Maps a JobRun onto the admin recompute-snapshots progress-bar JSON shape polled via
    GET /api/admin/task/{task_id} — a distinct shape/consumer from to_sync_status_dict above
    (that one serves the 4 already-migrated tasks' /sync-status endpoints). `state` mirrors
    Celery AsyncResult's own vocabulary (PENDING/PROGRESS/SUCCESS/FAILURE) since the frontend's
    TaskStatus.state TS type is a closed union over exactly those 4 strings — any other value
    renders a blank result box in SystemAdminPage.tsx, so an unrecognized run_id or a `running`
    row with no progress yet must map to PENDING, not fall through unmapped."""
    if run is None or (run.status == "running" and run.total_steps == 0):
        return {"state": "PENDING", "current": 0, "total": 0, "date": None, "error": None}
    if run.status == "running":
        return {
            "state": "PROGRESS", "current": run.current_step, "total": run.total_steps,
            "date": run.current_label, "error": None,
        }
    if run.status in ("success", "partial"):
        return {
            "state": "SUCCESS", "current": run.total_steps, "total": run.total_steps,
            "date": run.current_label, "error": None,
        }
    return {
        "state": "FAILURE", "current": run.current_step, "total": run.total_steps,
        "date": run.current_label, "error": run.error,
    }


def to_sync_status_dict(run: JobRun | None) -> dict:
    """Maps a JobRun onto the sync-status JSON shape every GET .../sync-status endpoint
    returns — a free function (not a JobRun method) since it must also represent the
    "never run" case, which a method can't cleanly do on a None receiver."""
    if run is None:
        return {
            "status": "never", "started_at": None, "finished_at": None,
            "total_tickers": 0, "succeeded": 0, "failed_tickers": [],
        }
    return {
        "status": run.status,
        "started_at": to_utc_iso(run.started_at),
        "finished_at": to_utc_iso(run.finished_at),
        "total_tickers": run.total_steps,
        "succeeded": run.succeeded_steps,
        "failed_tickers": run.failed_items,
    }


async def finish_run(
    run_id: int,
    status: str,
    total_steps: int = 0,
    succeeded_steps: int = 0,
    failed_items: list | None = None,
    error: str | None = None,
) -> None:
    Session, eng = _make_session()
    try:
        async with Session() as db:
            await _finish_run(
                db, run_id, status,
                total_steps=total_steps, succeeded_steps=succeeded_steps,
                failed_items=failed_items, error=error,
            )
    finally:
        await eng.dispose()


async def latest_sync_status(db: AsyncSession, task_name: str) -> dict:
    """A sync task's status for its sync-status route: its latest run, as to_sync_status_dict."""
    return to_sync_status_dict(await get_latest_run(db, task_name))
