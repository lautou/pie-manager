# SPDX-License-Identifier: AGPL-3.0-or-later
"""Database backup (pg_dump, custom format) and restore (pg_restore) for the System
administration page.

pg_dump/pg_restore/psql are run by bare name: the native Windows launcher puts its bundled
pgsql bin directory first on PATH. Their stderr is decoded with errors="replace" (its
encoding follows the OS console codepage, e.g. cp1252 on a French-locale Windows), and an
OSError at launch (e.g. Defender blocking an unsigned binary) is reported apart from a failed
exit code.
"""
from __future__ import annotations

import os
import subprocess
import tempfile
import time
from urllib.parse import urlparse

from fastapi import HTTPException

from app.core.errors import api_error
from app.core.config import settings

# A smaller upload can't be a pg_dump custom-format file.
MIN_DUMP_BYTES = 100

# A restore is retried on a deadlock (SQLSTATE 40P01), see restore_dump.
RESTORE_ATTEMPTS = 3
RESTORE_RETRY_DELAY_SECONDS = 1.0
DEADLOCK_SQLSTATE = "40P01"

# Prepended to the restore script, in the same transaction: see restore_dump.
RESET_SCHEMA_SQL = b"DROP SCHEMA public CASCADE;\nCREATE SCHEMA public;\n"


def pg_conn_args() -> tuple[list[str], dict[str, str]]:
    """Parse DATABASE_URL → (psql/pg_dump connection args, env with PGPASSWORD)."""
    url = settings.database_url.replace("postgresql+asyncpg://", "postgresql://")
    p = urlparse(url)
    args = [
        "-h", p.hostname or "localhost",
        "-p", str(p.port or 5432),
        "-U", p.username or "pie",
        "-d", (p.path or "/pie_db").lstrip("/"),
    ]
    env = os.environ.copy()
    env["PGPASSWORD"] = p.password or ""
    return args, env


def _launch(tool: str, args: list[str], **kwargs) -> subprocess.CompletedProcess:
    """Run a PostgreSQL client tool, turning a launch failure into a clean API error."""
    try:
        return subprocess.run([tool, *args], capture_output=True, **kwargs)
    except OSError as exc:
        raise api_error(500, "backup.launch_failed", "Could not launch {tool}: {error}", tool=tool, error=str(exc)) from exc


def dump_database() -> bytes:
    """Full pg_dump in custom binary format (.dump): compressed, fast restore."""
    conn_args, env = pg_conn_args()
    result = _launch("pg_dump", [*conn_args, "--format=custom", "--no-owner", "--no-privileges"], env=env)
    if result.returncode != 0:
        raise api_error(
            500, "backup.dump_failed", "pg_dump failed: {error}",
            error=result.stderr.decode(errors='replace')[:400],
        )
    return result.stdout


def _restore_failed(stderr: bytes) -> HTTPException:
    return api_error(500, "backup.restore_failed", "Restore failed: {error}", error=stderr.decode(errors="replace")[:400])


def render_restore_script(dump_path: str) -> bytes:
    """The SQL script pg_restore would run for the dump, without running it."""
    result = _launch("pg_restore", ["--no-owner", "--no-privileges", "--file=-", dump_path])
    if result.returncode != 0:
        raise _restore_failed(result.stderr)
    return result.stdout


def apply_restore_script(conn_args: list[str], env: dict[str, str], script: bytes) -> None:
    """Run the schema reset and the restore script as one transaction, retrying on a deadlock."""
    attempt = 1
    while True:
        result = _launch(
            "psql",
            [*conn_args, "--single-transaction", "--quiet", "-v", "ON_ERROR_STOP=1",
             "-v", "VERBOSITY=verbose", "--file=-"],
            input=RESET_SCHEMA_SQL + script, env=env,
        )
        if result.returncode == 0:
            return
        if DEADLOCK_SQLSTATE.encode() not in result.stderr or attempt == RESTORE_ATTEMPTS:
            raise _restore_failed(result.stderr)
        attempt += 1
        time.sleep(RESTORE_RETRY_DELAY_SECONDS)


def restore_dump(filename: str | None, dump_bytes: bytes) -> None:
    """
    Restore a pg_dump custom-format backup: drop and recreate the public schema, then reload
    the dump, all in one transaction.

    Why reset the schema: pg_restore --clean only drops objects present IN THE DUMP, so
    restoring a backup older than a migration that added a table left that table behind while
    alembic_version went back, and the next startup failed re-running the migration (confirmed
    live: a Windows install crash-looped on `bond_perf_configs`).

    Why one transaction (issue #321): pgq-worker keeps writing while a restore runs. Done in
    steps, its startup jobs inserted job_runs rows into a freshly restored table before its
    primary key was rebuilt, failing the restore, and DROP SCHEMA, which locks every table in
    turn, could deadlock with it. In one transaction the other sessions wait for the COMMIT
    and never see a half-restored database; a deadlock rolls everything back and is retried,
    as PostgreSQL's docs advise. It is recognised by its SQLSTATE, which VERBOSITY=verbose
    prints whatever the language of the server's messages. --single-transaction was once
    avoided because a newer pg_dump's `SET transaction_timeout` broke a restore into
    PostgreSQL 16; every install now runs 18 or later, which knows that setting.
    """
    if not filename or not filename.endswith(".dump"):
        raise api_error(400, "backup.dump_file_required", "A .dump file is required")
    if len(dump_bytes) < MIN_DUMP_BYTES:
        raise api_error(400, "backup.file_too_small", "The file is too small or empty")

    with tempfile.NamedTemporaryFile(suffix=".dump", delete=False) as tmp:
        tmp.write(dump_bytes)
        tmpfile = tmp.name
    try:
        script = render_restore_script(tmpfile)
    finally:
        os.unlink(tmpfile)

    conn_args, env = pg_conn_args()
    apply_restore_script(conn_args, env, script)
