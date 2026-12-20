# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for /api/admin — backup, restore, and task-status endpoints.

Safety guarantee
----------------
All backup and restore tests mock subprocess.run so that pg_dump and psql
are NEVER called against any real database. The production database (ude_db)
is completely untouched by this test suite.

All 6 background tasks now go through PgQueuer/job_runs (issue #66 steps 3+4) — task-status
tests mock app.tasks.job_runs.get_by_id directly rather than celery.result.AsyncResult; the
exhaustive 5-row state-mapping table itself is unit-tested directly in test_job_runs.py
(to_task_status_dict), so only representative router-integration cases live here.
"""

import io
import json
import subprocess
import threading
from datetime import date, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import AsyncClient, ASGITransport

from app.core.database import get_db
from app.core.pgq import get_pgq_queries
from app.main import app as fastapi_app
from app.models.system_setting import SystemSetting
from app.services import backup_service
from app.tasks import job_runs
from app.services.github_update_service import CACHE_KEY


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _dump_file(content: str | bytes, filename: str = "backup.dump"):
    if isinstance(content, str):
        content = content.encode()
    return ("file", (filename, io.BytesIO(content), "application/octet-stream"))


def _make_proc(returncode: int = 0, stdout: bytes = b"", stderr: bytes = b""):
    """Build a mock CompletedProcess returned by subprocess.run."""
    proc = MagicMock(spec=subprocess.CompletedProcess)
    proc.returncode = returncode
    proc.stdout = stdout
    proc.stderr = stderr
    return proc


def _client():
    return AsyncClient(transport=ASGITransport(app=fastapi_app), base_url="http://test")


# ---------------------------------------------------------------------------
# Backup — GET /backup
# ---------------------------------------------------------------------------

async def test_backup_returns_sql_from_pg_dump():
    """
    GET /backup calls pg_dump subprocess and streams its stdout.
    subprocess.run is mocked → pg_dump never runs, production DB is safe.
    """
    fake_sql = b"-- pg_dump backup\nDROP TABLE IF EXISTS transactions;\nCREATE TABLE transactions ();\n"
    mock_proc = _make_proc(stdout=fake_sql)

    with patch("app.services.backup_service.subprocess.run", return_value=mock_proc) as mock_run:
        async with _client() as client:
            r = await client.get("/api/admin/backup")

    assert r.status_code == 200
    assert "application/octet-stream" in r.headers["content-type"]
    assert b"pg_dump backup" in r.content
    # Verify pg_dump was called with expected flags
    call_args = mock_run.call_args[0][0]
    assert "pg_dump" in call_args
    assert "--format=custom" in call_args


async def test_backup_and_restore_run_off_the_event_loop_thread():
    """pg_dump/psql block for as long as the database takes: run on the event loop, they
    froze every other request, health checks included, and HAProxy marked the backend down."""
    loop_thread = threading.current_thread()
    threads = []

    def run(*_args, **_kwargs):
        threads.append(threading.current_thread())
        return _make_proc(stdout=b"-- dump\n")

    with patch("app.services.backup_service.subprocess.run", side_effect=run):
        async with _client() as client:
            assert (await client.get("/api/admin/backup")).status_code == 200
            assert (await client.post("/api/admin/restore", files=[_dump_file(DUMP)])).status_code == 200

    assert len(threads) == 3  # pg_dump, then pg_restore and psql
    assert all(t is not loop_thread for t in threads)


async def test_backup_pg_dump_failure_returns_500():
    """pg_dump returncode != 0 → 500 with stderr detail."""
    mock_proc = _make_proc(returncode=1, stderr=b"pg_dump: connection refused")

    with patch("app.services.backup_service.subprocess.run", return_value=mock_proc):
        async with _client() as client:
            r = await client.get("/api/admin/backup")

    assert r.status_code == 500
    assert r.json()["detail"]["code"] == "backup.dump_failed"


async def test_backup_non_utf8_stderr_does_not_crash():
    """Same non-UTF-8-stderr class of bug as restore (see test_restore_non_utf8_stderr_does_not_crash),
    fixed identically in the backup path for consistency even though it wasn't the one confirmed
    live."""
    mock_proc = _make_proc(returncode=1, stderr=b"pg_dump: erreur : \xe9chec de connexion")

    with patch("app.services.backup_service.subprocess.run", return_value=mock_proc):
        async with _client() as client:
            r = await client.get("/api/admin/backup")

    assert r.status_code == 500
    assert r.json()["detail"]["code"] == "backup.dump_failed" and "chec de connexion" in r.json()["detail"]["params"]["error"]


async def test_backup_pg_dump_not_found_returns_clean_500():
    """
    subprocess.run raising OSError (e.g. pg_dump.exe not launchable — Defender/AV block,
    missing binary) → a clean HTTPException detail, not an unhandled-exception bare 500.
    """
    with patch("app.services.backup_service.subprocess.run", side_effect=FileNotFoundError("pg_dump")):
        async with _client() as client:
            r = await client.get("/api/admin/backup")

    assert r.status_code == 500
    assert r.json()["detail"]["params"] == {"tool": "pg_dump", "error": "pg_dump"}


async def test_backup_content_disposition_header():
    """Response carries a Content-Disposition attachment header with .dump filename."""
    mock_proc = _make_proc(stdout=b"-- backup\n")

    with patch("app.services.backup_service.subprocess.run", return_value=mock_proc):
        async with _client() as client:
            r = await client.get("/api/admin/backup")

    assert r.status_code == 200
    cd = r.headers.get("content-disposition", "")
    assert "attachment" in cd
    assert ".dump" in cd


# ---------------------------------------------------------------------------
# Restore — input validation (subprocess never reached)
# ---------------------------------------------------------------------------

async def test_restore_wrong_extension_returns_400():
    """Non-.dump file extension → 400 before subprocess is called."""
    with patch("app.services.backup_service.subprocess.run") as mock_run:
        async with _client() as client:
            r = await client.post(
                "/api/admin/restore",
                files=[_dump_file(b"SELECT 1;" * 20, filename="backup.csv")],
            )
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "backup.dump_file_required"
    mock_run.assert_not_called()


async def test_restore_file_too_small_returns_400():
    """File smaller than 100 bytes → 400 before subprocess is called."""
    with patch("app.services.backup_service.subprocess.run") as mock_run:
        async with _client() as client:
            r = await client.post(
                "/api/admin/restore",
                files=[_dump_file(b"SELECT 1;", filename="backup.dump")],
            )
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "backup.file_too_small"
    mock_run.assert_not_called()


# ---------------------------------------------------------------------------
# Restore — pg_restore renders the script, psql applies it in one transaction
# (subprocess.run mocked: nothing ever touches a database)
# ---------------------------------------------------------------------------

DUMP = b"-- backup\n" + b"x" * 120
SCRIPT = b"CREATE TABLE t (id int);\n"
DEADLOCK_STDERR = b"ERROR:  40P01: deadlock detected\nDETAIL:  Process 91 waits for AccessExclusiveLock"


async def _restore(*results):
    """POST a dump with subprocess.run returning (or raising) each of results in turn."""
    with patch("app.services.backup_service.subprocess.run", side_effect=list(results)) as mock_run, \
         patch("app.services.backup_service.time.sleep") as mock_sleep:
        async with _client() as client:
            r = await client.post("/api/admin/restore", files=[_dump_file(DUMP)])
    return r, mock_run, mock_sleep


async def test_restore_resets_schema_and_restores_in_one_transaction():
    """pg_restore only renders the SQL; psql runs the schema reset plus that SQL as one
    transaction, stopping at the first error (issue #321)."""
    r, mock_run, mock_sleep = await _restore(_make_proc(stdout=SCRIPT), _make_proc())

    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    render_args = mock_run.call_args_list[0][0][0]
    assert render_args[0] == "pg_restore" and "--file=-" in render_args
    assert render_args[-1].endswith(".dump")
    apply_call = mock_run.call_args_list[1]
    apply_args = apply_call[0][0]
    assert apply_args[0] == "psql"
    assert {"--single-transaction", "ON_ERROR_STOP=1", "VERBOSITY=verbose", "--file=-"} <= set(apply_args)
    assert apply_call.kwargs["input"] == backup_service.RESET_SCHEMA_SQL + SCRIPT
    mock_sleep.assert_not_called()


async def test_restore_retries_after_a_deadlock():
    """A deadlock rolls the whole transaction back; it is retried and the restore succeeds."""
    r, mock_run, mock_sleep = await _restore(
        _make_proc(stdout=SCRIPT), _make_proc(returncode=1, stderr=DEADLOCK_STDERR), _make_proc(),
    )

    assert r.status_code == 200
    assert [call[0][0][0] for call in mock_run.call_args_list] == ["pg_restore", "psql", "psql"]
    mock_sleep.assert_called_once_with(backup_service.RESTORE_RETRY_DELAY_SECONDS)


async def test_restore_gives_up_after_repeated_deadlocks():
    deadlock = _make_proc(returncode=1, stderr=DEADLOCK_STDERR)
    attempts = backup_service.RESTORE_ATTEMPTS
    r, mock_run, _ = await _restore(_make_proc(stdout=SCRIPT), *[deadlock] * attempts)

    assert r.status_code == 500
    assert r.json()["detail"]["code"] == "backup.restore_failed"
    assert "40P01" in r.json()["detail"]["params"]["error"]
    assert mock_run.call_count == 1 + attempts


async def test_restore_other_errors_are_not_retried():
    r, mock_run, mock_sleep = await _restore(
        _make_proc(stdout=SCRIPT), _make_proc(returncode=3, stderr=b"ERROR:  42P01: relation does not exist"),
    )

    assert r.status_code == 500
    assert "relation does not exist" in r.json()["detail"]["params"]["error"]
    assert mock_run.call_count == 2
    mock_sleep.assert_not_called()


async def test_restore_unreadable_dump_returns_500_before_touching_the_database():
    """pg_restore can't read the file → 500, and psql never runs."""
    r, mock_run, _ = await _restore(
        _make_proc(returncode=1, stderr=b"pg_restore: error: input file does not appear to be a valid archive"),
    )

    assert r.status_code == 500
    assert r.json()["detail"]["code"] == "backup.restore_failed"
    assert mock_run.call_count == 1


@pytest.mark.parametrize("failing_tool", ["pg_restore", "psql"])
async def test_restore_tool_not_launchable_returns_clean_500(failing_tool):
    """
    subprocess.run raising OSError (e.g. pg_restore.exe blocked by Defender, missing binary)
    → a clean detail naming the tool, not a bare 500. Confirmed live: this gap produced a
    detail-less AxiosError 500 on a fresh Windows install's first restore.
    """
    if failing_tool == "pg_restore":
        results = [FileNotFoundError(failing_tool)]
    else:
        results = [_make_proc(stdout=SCRIPT), FileNotFoundError(failing_tool)]
    r, _, _ = await _restore(*results)

    assert r.status_code == 500
    assert r.json()["detail"]["params"] == {"tool": failing_tool, "error": failing_tool}


async def test_restore_stderr_truncated_to_400_chars():
    r, _, _ = await _restore(_make_proc(stdout=SCRIPT), _make_proc(returncode=3, stderr=b"E" * 600))

    assert r.status_code == 500
    assert len(r.json()["detail"]["params"]["error"]) == 400


async def test_restore_non_utf8_stderr_does_not_crash():
    """
    stderr follows the OS console codepage, not necessarily UTF-8: a French-locale Windows
    emits cp1252. Confirmed live: a bare .decode() crashed with UnicodeDecodeError before the
    real error could be reported.
    """
    # 0xe9 is "é" in cp1252/Latin-1, not a valid standalone UTF-8 byte.
    r, _, _ = await _restore(
        _make_proc(stdout=SCRIPT), _make_proc(returncode=3, stderr=b"psql: erreur : \xe9chec de connexion"),
    )

    assert r.status_code == 500
    assert "chec de connexion" in r.json()["detail"]["params"]["error"]


@pytest.mark.parametrize("render_ok", [True, False])
async def test_restore_temp_file_is_always_removed(render_ok):
    """The uploaded dump's temp file is deleted whether pg_restore can read it or not."""
    deleted: list[str] = []
    real_remove = __import__("os").unlink

    def capture(path: str):
        deleted.append(path)
        real_remove(path)

    render = _make_proc(stdout=SCRIPT) if render_ok else _make_proc(returncode=1, stderr=b"bad archive")
    with patch("app.services.backup_service.os.unlink", side_effect=capture):
        await _restore(render, _make_proc())

    assert len(deleted) == 1 and deleted[0].endswith(".dump")


# ---------------------------------------------------------------------------
# Task status — job_runs-backed (issue #66 step 4); see test_job_runs.py's
# to_task_status_dict tests for the exhaustive 5-row mapping-table coverage.
# ---------------------------------------------------------------------------

async def test_task_status_unknown_id_returns_pending():
    with patch("app.tasks.job_runs.get_by_id", new_callable=AsyncMock, return_value=None):
        async with _client() as client:
            r = await client.get("/api/admin/task/123")
    assert r.status_code == 200
    body = r.json()
    assert body["state"] == "PENDING"
    assert body["current"] == 0
    assert body["error"] is None


async def test_task_status_progress():
    fake_run = MagicMock()
    fake_run.status = "running"
    fake_run.current_step = 3
    fake_run.total_steps = 10
    fake_run.current_label = "2026-05-16"
    with patch("app.tasks.job_runs.get_by_id", new_callable=AsyncMock, return_value=fake_run):
        async with _client() as client:
            r = await client.get("/api/admin/task/456")
    body = r.json()
    assert body["state"] == "PROGRESS"
    assert body["current"] == 3
    assert body["total"] == 10
    assert body["date"] == "2026-05-16"


async def test_task_status_success():
    fake_run = MagicMock()
    fake_run.status = "success"
    fake_run.total_steps = 8
    fake_run.current_label = "2026-05-20"
    with patch("app.tasks.job_runs.get_by_id", new_callable=AsyncMock, return_value=fake_run):
        async with _client() as client:
            r = await client.get("/api/admin/task/789")
    body = r.json()
    assert body["state"] == "SUCCESS"
    assert body["current"] == 8
    assert body["total"] == 8


async def test_task_status_failure_with_error():
    fake_run = MagicMock()
    fake_run.status = "failed"
    fake_run.current_step = 2
    fake_run.total_steps = 10
    fake_run.current_label = "2026-05-17"
    fake_run.error = "something went wrong"
    with patch("app.tasks.job_runs.get_by_id", new_callable=AsyncMock, return_value=fake_run):
        async with _client() as client:
            r = await client.get("/api/admin/task/111")
    body = r.json()
    assert body["state"] == "FAILURE"
    assert body["error"] == "something went wrong"


async def test_task_status_malformed_id_returns_404():
    """task_id must parse as an int (job_runs.id) — a non-numeric id (e.g. a stale Celery
    UUID from before this endpoint's cutover) is a clean 404, not a 500."""
    async with _client() as client:
        r = await client.get("/api/admin/task/not-a-number")
    assert r.status_code == 404


# ---------------------------------------------------------------------------
# PgQueuer dispatch endpoints
# ---------------------------------------------------------------------------

async def test_refresh_prices_dispatches_via_pgqueuer():

    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[42])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/refresh-prices")
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)

    assert r.status_code == 200
    assert r.json()["job_id"] == 42
    mock_queries.enqueue.assert_called_once_with("refresh_prices_live", payload=b"on_demand")


async def test_fill_missing_snapshots_dispatches_via_pgqueuer():

    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[7])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/fill-missing-snapshots")
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)

    assert r.status_code == 200
    assert r.json()["task_id"] == "7"
    mock_queries.enqueue.assert_called_once_with("fill_missing_snapshots", payload=b"on_demand")


async def test_recompute_snapshots_valid_range():

    start = (date.today() - timedelta(days=10)).isoformat()
    end = (date.today() - timedelta(days=1)).isoformat()

    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[1])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/recompute-snapshots",
                                  json={"start_date": start, "end_date": end})
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)

    assert r.status_code == 200
    task_id = r.json()["task_id"]
    assert task_id.isdigit()

    mock_queries.enqueue.assert_called_once()
    call_args = mock_queries.enqueue.call_args
    assert call_args[0][0] == "recompute_snapshots_range"
    payload = json.loads(call_args.kwargs["payload"])
    assert payload == {"start": start, "end": end, "run_id": int(task_id)}


async def test_recompute_snapshots_end_exceeds_yesterday_returns_400():

    future = (date.today() + timedelta(days=1)).isoformat()
    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[1])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/recompute-snapshots",
                                  json={"start_date": "2025-01-01", "end_date": future})
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)
    assert r.status_code == 400
    mock_queries.enqueue.assert_not_called()


async def test_recompute_snapshots_start_after_end_returns_400():

    yesterday = (date.today() - timedelta(days=1)).isoformat()
    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[1])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/recompute-snapshots",
                                  json={"start_date": yesterday, "end_date": "2020-01-01"})
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)
    assert r.status_code == 400
    mock_queries.enqueue.assert_not_called()


async def test_recompute_snapshots_no_end_date_defaults_to_yesterday():

    start = (date.today() - timedelta(days=7)).isoformat()
    yesterday = (date.today() - timedelta(days=1)).isoformat()

    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(return_value=[2])

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/recompute-snapshots",
                                  json={"start_date": start})
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)

    assert r.status_code == 200
    payload = json.loads(mock_queries.enqueue.call_args.kwargs["payload"])
    assert payload["start"] == start
    assert payload["end"] == yesterday


async def test_recompute_snapshots_enqueue_failure_marks_run_failed_and_503():

    start = (date.today() - timedelta(days=3)).isoformat()
    end = (date.today() - timedelta(days=1)).isoformat()

    mock_queries = MagicMock()
    mock_queries.enqueue = AsyncMock(side_effect=RuntimeError("queue unavailable"))

    fastapi_app.dependency_overrides[get_pgq_queries] = lambda: mock_queries
    try:
        async with _client() as client:
            r = await client.post("/api/admin/recompute-snapshots",
                                  json={"start_date": start, "end_date": end})
    finally:
        fastapi_app.dependency_overrides.pop(get_pgq_queries, None)

    assert r.status_code == 503
    # The run_id created before the failed enqueue must be marked failed, not left
    # orphaned "running" forever for a job that was never actually queued.
    run = await job_runs.get_latest("recompute_snapshots_range")
    assert run is not None
    assert run.status == "failed"


# ---------------------------------------------------------------------------
# Sync status
# ---------------------------------------------------------------------------

async def test_sync_status_never_synced():
    with patch("app.tasks.job_runs.get_latest_run", new_callable=AsyncMock, return_value=None):
        async with _client() as client:
            r = await client.get("/api/admin/sync-status")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "never"
    assert body["failed_tickers"] == []


async def test_sync_status_returns_last_sync():

    fake_run = MagicMock()
    fake_run.status = "partial"
    fake_run.started_at = datetime(2026, 5, 16, 10, 0, 0)
    fake_run.finished_at = datetime(2026, 5, 16, 10, 0, 5)
    fake_run.total_steps = 5
    fake_run.succeeded_steps = 3
    fake_run.failed_items = ["X.PA", "Y.DE"]

    with patch("app.tasks.job_runs.get_latest_run", new_callable=AsyncMock, return_value=fake_run):
        async with _client() as client:
            r = await client.get("/api/admin/sync-status")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "partial"
    assert body["failed_tickers"] == ["X.PA", "Y.DE"]


# ---------------------------------------------------------------------------
# Version — GET /api/admin/version
# ---------------------------------------------------------------------------

async def test_version_endpoint_fallback_unknown():
    """GET /api/admin/version returns UNKNOWN when no version env var is set."""
    with patch.dict("os.environ", {}, clear=False):
        env = {k: v for k, v in __import__("os").environ.items()
               if k not in ("INSTALLER_VERSION", "APP_VERSION")}
        with patch.dict("os.environ", env, clear=True):
            async with _client() as client:
                r = await client.get("/api/admin/version")
    assert r.status_code == 200
    assert r.json()["version"] == "UNKNOWN"


async def test_version_endpoint_installer_version_takes_priority():
    """INSTALLER_VERSION takes priority over APP_VERSION."""
    with patch.dict("os.environ", {"INSTALLER_VERSION": "1.0.6", "APP_VERSION": "1.0.0"}):
        async with _client() as client:
            r = await client.get("/api/admin/version")
    assert r.status_code == 200
    assert r.json()["version"] == "1.0.6"


async def test_version_endpoint_from_app_version_fallback():
    """Falls back to APP_VERSION when INSTALLER_VERSION is not set."""
    env = {k: v for k, v in __import__("os").environ.items() if k != "INSTALLER_VERSION"}
    with patch.dict("os.environ", {**env, "APP_VERSION": "1.2.3"}, clear=True):
        async with _client() as client:
            r = await client.get("/api/admin/version")
    assert r.status_code == 200
    assert r.json()["version"] == "1.2.3"


# ---------------------------------------------------------------------------
# GitHub update status — GET /api/admin/github-update-status (issue #113)
# ---------------------------------------------------------------------------
# Router-wiring-level checks only — compute_github_update_status's own branches (never/
# error/up_to_date/update_available) are exhaustively unit-tested in test_github_update.py.

async def test_github_update_status_endpoint_never_checked():

    mock_db = _make_async_db(scalar_return=None)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        with patch.dict("os.environ", {"APP_VERSION": "1.4.6"}):
            async with _client() as client:
                r = await client.get("/api/admin/github-update-status")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "never"
        assert body["current_version"] == "1.4.6"
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


async def test_github_update_status_endpoint_update_available():

    cached = {"latest_version": "1.4.6", "release_url": "https://github.com/x/releases/tag/v1.4.6",
              "checked_at": "2026-08-18T00:00:00+00:00", "error": None}
    setting = SystemSetting(key=CACHE_KEY, value=json.dumps(cached))
    mock_db = _make_async_db(scalar_return=setting)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        with patch.dict("os.environ", {"APP_VERSION": "1.4.2"}):
            async with _client() as client:
                r = await client.get("/api/admin/github-update-status")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "update_available"
        assert body["latest_version"] == "1.4.6"
        assert body["release_url"] == "https://github.com/x/releases/tag/v1.4.6"
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


# ---------------------------------------------------------------------------
# Health — GET /api/admin/health
# ---------------------------------------------------------------------------

async def test_health_ok():
    """GET /api/admin/health returns 200 when DB executes successfully."""

    async def working_db():
        mock = AsyncMock()
        mock.execute.return_value = MagicMock()
        yield mock

    fastapi_app.dependency_overrides[get_db] = working_db
    try:
        async with _client() as c:
            r = await c.get("/api/admin/health")
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)

    assert r.status_code == 200
    assert r.json() == {"status": "healthy"}


async def test_health_db_unavailable():
    """GET /api/admin/health returns 503 when DB raises."""

    async def broken_db():
        mock = AsyncMock()
        mock.execute.side_effect = Exception("DB unavailable")
        yield mock

    fastapi_app.dependency_overrides[get_db] = broken_db
    try:
        async with _client() as c:
            r = await c.get("/api/admin/health")
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)

    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "admin.database_unavailable"


# ---------------------------------------------------------------------------
# System settings — GET /PUT /DELETE /api/admin/settings/{key}
# ---------------------------------------------------------------------------

def _make_async_db(scalar_return=None):
    """Build an AsyncMock DB session for settings endpoint tests."""
    mock_result = MagicMock()
    mock_result.scalar_one_or_none.return_value = scalar_return
    mock_db = AsyncMock()
    mock_db.execute.return_value = mock_result
    mock_db.add = MagicMock()  # add is synchronous
    return mock_db


async def test_get_setting_never_saved_returns_null_value():
    """GET /settings/{key} → 200 with a null value when the key was never saved."""

    mock_db = _make_async_db(scalar_return=None)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        async with _client() as client:
            r = await client.get("/api/admin/settings/nonexistent_key")
        assert r.status_code == 200
        assert r.json() == {"key": "nonexistent_key", "value": None}
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


async def test_get_setting_found_returns_key_value():
    """GET /settings/{key} → returns key and value when setting exists."""

    setting = SystemSetting(key="example.setting", value="value-1")
    mock_db = _make_async_db(scalar_return=setting)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        async with _client() as client:
            r = await client.get("/api/admin/settings/example.setting")
        assert r.status_code == 200
        body = r.json()
        assert body["key"] == "example.setting"
        assert body["value"] == "value-1"
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


async def test_put_setting_creates_new_setting():
    """PUT /settings/{key} → creates setting when it doesn't exist yet."""

    mock_db = _make_async_db(scalar_return=None)  # not found → create

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        async with _client() as client:
            r = await client.put("/api/admin/settings/example.setting",
                                 json={"value": "value-new"})
        assert r.status_code == 200
        body = r.json()
        assert body["key"] == "example.setting"
        assert body["value"] == "value-new"
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


async def test_put_setting_updates_existing_setting():
    """PUT /settings/{key} → updates value when setting already exists."""

    existing = SystemSetting(key="example.setting", value="value-old")
    mock_db = _make_async_db(scalar_return=existing)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        async with _client() as client:
            r = await client.put("/api/admin/settings/example.setting",
                                 json={"value": "value-updated"})
        assert r.status_code == 200
        body = r.json()
        assert body["value"] == "value-updated"
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


async def test_put_setting_rejects_a_non_string_value():
    """PUT /settings/{key} → 422 when value isn't a string (settings are stored as text)."""
    async with _client() as client:
        r = await client.put("/api/admin/settings/example.setting", json={"value": {"a": 1}})
    assert r.status_code == 422


async def test_delete_setting_removes_existing_setting():
    """DELETE /settings/{key} → 204 when setting exists and is deleted."""

    existing = SystemSetting(key="example.setting", value="value")
    mock_db = _make_async_db(scalar_return=existing)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        async with _client() as client:
            r = await client.delete("/api/admin/settings/example.setting")
        assert r.status_code == 204
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)


async def test_delete_setting_nonexistent_returns_204():
    """DELETE /settings/{key} → 204 (no-op) when setting does not exist."""

    mock_db = _make_async_db(scalar_return=None)

    async def override_get_db():
        yield mock_db

    fastapi_app.dependency_overrides[get_db] = override_get_db
    try:
        async with _client() as client:
            r = await client.delete("/api/admin/settings/nonexistent_key")
        assert r.status_code == 204
    finally:
        fastapi_app.dependency_overrides.pop(get_db, None)
