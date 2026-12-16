# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
import json
from datetime import date, timedelta, datetime
from typing import Optional

from fastapi import APIRouter, Depends, UploadFile, File
from sqlalchemy import text
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from pgqueuer import Queries
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import api_error
from app.tasks import job_runs
from app.services.backup_service import dump_database, restore_dump
from app.core.database import get_db
from app.core.pgq import get_pgq_queries

router = APIRouter(tags=["admin"])


def yesterday() -> date:
    return date.today() - timedelta(days=1)


# ── Backup and restore, see backup_service ─────────────────────────────────

@router.get("/backup")
async def download_backup():
    """Full pg_dump backup in custom binary format (.dump) — compressed, fast restore."""
    filename = f"pie_backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.dump"
    return StreamingResponse(
        iter([dump_database()]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/restore")
async def restore_backup(file: UploadFile = File(...)):
    """Restore a pg_dump custom-format backup (see backup_service.restore_dump)."""
    restore_dump(file.filename, await file.read())
    return {"status": "ok", "message": "Restore completed successfully."}


# ── Snapshot recomputation ─────────────────────────────────────────────────

class RecomputeRequest(BaseModel):
    start_date: date
    end_date: Optional[date] = None


class TaskStatus(BaseModel):
    task_id: str
    state: str
    current: int = 0
    total: int = 0
    date: Optional[str] = None
    error: Optional[str] = None


@router.post("/refresh-prices", response_model=dict)
async def refresh_prices(queries: Queries = Depends(get_pgq_queries)):
    """Trigger manual price refresh via PgQueuer (admin use)."""
    job_ids = await queries.enqueue("refresh_prices_live", payload=b"on_demand")
    return {"job_id": job_ids[0], "status": "queued", "date": date.today().isoformat()}


@router.get("/sync-status")
async def get_sync_status():
    """Return the last price sync status from job_runs (populated by PgQueuer)."""
    run = await job_runs.get_latest("refresh_prices_live")
    return job_runs.to_sync_status_dict(run)


@router.post("/fill-missing-snapshots", response_model=dict)
async def fill_missing_snapshots_endpoint(queries: Queries = Depends(get_pgq_queries)):
    """Trigger fill of all missing daily snapshots up to yesterday.
    Called automatically on startup and at midnight by the frontend — fire-and-forget, never
    polled (see useAutoRefresh.ts), so the returned task_id only needs to exist as a string."""
    job_ids = await queries.enqueue("fill_missing_snapshots", payload=b"on_demand")
    return {"task_id": str(job_ids[0])}


@router.post("/recompute-snapshots", response_model=dict)
async def trigger_recompute(body: RecomputeRequest, queries: Queries = Depends(get_pgq_queries)):
    end = body.end_date or yesterday()
    if end > yesterday():
        raise api_error(400, "admin.end_date_after_yesterday", "end_date cannot exceed yesterday ({yesterday})", yesterday=yesterday().isoformat())
    if body.start_date > end:
        raise api_error(400, "admin.start_after_end", "start_date must be before end_date")

    # Created here (not inside the PgQueuer entrypoint) so the client gets a pollable task_id
    # back immediately, even before the job is picked up — see snapshots.py's
    # _run_recompute_snapshots and pgq_app.py's entrypoint for the rest of this task's
    # deliberately different run_id lifecycle.
    run_id = await job_runs.start_run("recompute_snapshots_range", trigger="on_demand")
    payload = json.dumps(
        {"start": body.start_date.isoformat(), "end": end.isoformat(), "run_id": run_id}
    ).encode()
    try:
        await queries.enqueue("recompute_snapshots_range", payload=payload)
    except Exception as exc:
        await job_runs.finish_run(run_id, status="failed", error=str(exc)[:200])
        raise api_error(503, "job.queue_unavailable", "Job queue unavailable") from exc
    return {"task_id": str(run_id)}


@router.get("/task/{task_id}", response_model=TaskStatus)
async def get_task_status(task_id: str):
    try:
        run_id = int(task_id)
    except ValueError:
        raise api_error(404, "admin.task_not_found", "Task not found")
    run = await job_runs.get_by_id(run_id)
    return TaskStatus(task_id=task_id, **job_runs.to_task_status_dict(run))


# ── System settings ────────────────────────────────────────────────────────

@router.get("/settings/{key}")
async def get_setting(key: str, db: AsyncSession = Depends(get_db)):
    from app.models.system_setting import SystemSetting
    result = await db.execute(select(SystemSetting).where(SystemSetting.key == key))
    setting = result.scalar_one_or_none()
    if not setting:
        raise api_error(404, "admin.setting_not_found", "Setting not found.")
    return {"key": setting.key, "value": setting.value}


@router.put("/settings/{key}")
async def set_setting(key: str, body: dict, db: AsyncSession = Depends(get_db)):
    from app.models.system_setting import SystemSetting
    value = body.get("value", "")
    result = await db.execute(select(SystemSetting).where(SystemSetting.key == key))
    setting = result.scalar_one_or_none()
    if setting:
        setting.value = value
    else:
        setting = SystemSetting(key=key, value=value)
        db.add(setting)
    await db.commit()
    return {"key": key, "value": value}


@router.delete("/settings/{key}", status_code=204)
async def delete_setting(key: str, db: AsyncSession = Depends(get_db)):
    from app.models.system_setting import SystemSetting
    result = await db.execute(select(SystemSetting).where(SystemSetting.key == key))
    setting = result.scalar_one_or_none()
    if setting:
        await db.delete(setting)
        await db.commit()


# ── Health ────────────────────────────────────────────────────────────────

@router.get("/health")
async def health_check(db: AsyncSession = Depends(get_db)):
    """Returns 200 when DB is reachable, 503 otherwise.
    Probed by HAProxy active health checks every 2 s."""
    try:
        await db.execute(text("SELECT 1"))
        return {"status": "healthy"}
    except Exception:
        raise api_error(503, "admin.database_unavailable", "Database unavailable")


# ── Version ───────────────────────────────────────────────────────────────

@router.get("/version")
async def get_version():
    """Retourne la version de l'application.

    Priority: INSTALLER_VERSION env var (set by installer via .env)
              → APP_VERSION env var (fallback)
              → "UNKNOWN" (installer did not run or env not injected)
    """
    from app.tasks.github_update import get_current_version
    return {"version": get_current_version()}


@router.get("/github-update-status")
async def get_github_update_status(db: AsyncSession = Depends(get_db)):
    """Compares the running version against the latest GitHub release (issue #113). The
    actual GitHub API call happens periodically via app/tasks/pgq_app.py's scheduled
    check_github_update task; this endpoint only reads that cached result and computes the
    up_to_date/update_available verdict live against the current version."""
    from app.tasks.github_update import compute_github_update_status
    return await compute_github_update_status(db)
