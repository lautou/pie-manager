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
from urllib.parse import urlparse

from fastapi import HTTPException

from app.core.errors import api_error
from app.core.config import settings

# A smaller upload can't be a pg_dump custom-format file.
MIN_DUMP_BYTES = 100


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


def dump_database() -> bytes:
    """Full pg_dump in custom binary format (.dump): compressed, fast restore."""
    conn_args, env = pg_conn_args()
    try:
        result = subprocess.run(
            ["pg_dump", *conn_args, "--format=custom", "--no-owner", "--no-privileges"],
            capture_output=True, env=env,
        )
    except OSError as exc:
        raise api_error(500, "backup.launch_failed", "Could not launch {tool}: {error}", tool="pg_dump", error=str(exc)) from exc
    if result.returncode != 0:
        raise api_error(
            500, "backup.dump_failed", "pg_dump failed: {error}",
            error=result.stderr.decode(errors='replace')[:400],
        )
    return result.stdout


def reset_public_schema(conn_args: list[str], env: dict[str, str]) -> None:
    """
    Drop and recreate the public schema before restoring.

    pg_restore --clean --if-exists only drops/recreates objects that are present IN THE DUMP
    FILE — it never touches a table that exists in the live database but is absent from the
    dump. Restoring a backup older than a migration that has since added a table therefore
    leaves that newer table in place (orphaned) while alembic_version reverts to the backup's
    older revision, so the next app startup tries to re-run that migration and fails with a
    duplicate-object error. Confirmed live: a Windows install crash-looped with
    `asyncpg.exceptions.DuplicateTableError` on `bond_perf_configs` after restoring a backup
    taken before that table's migration existed. Resetting the schema first guarantees the
    post-restore state matches the dump exactly, with no leftover objects of any kind.
    """
    result = subprocess.run(
        ["psql", *conn_args, "-c", "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"],
        capture_output=True, env=env,
    )
    if result.returncode != 0:
        raise api_error(
            500, "backup.reset_failed", "Could not reset schema before restore: {error}",
            error=result.stderr.decode(errors='replace')[:400],
        )


def restore_dump(filename: str | None, sql_bytes: bytes) -> None:
    """Restore a pg_dump custom-format backup. The public schema is dropped and recreated
    first (see reset_public_schema), then pg_restore reloads it; --clean --if-exists stays for
    defense in depth but is a no-op against an already-empty schema."""
    if not filename or not filename.endswith(".dump"):
        raise api_error(400, "backup.dump_file_required", "A .dump file is required")
    if len(sql_bytes) < MIN_DUMP_BYTES:
        raise api_error(400, "backup.file_too_small", "The file is too small or empty")

    conn_args, env = pg_conn_args()

    with tempfile.NamedTemporaryFile(suffix=".dump", delete=False) as tmp:
        tmp.write(sql_bytes)
        tmpfile = tmp.name

    try:
        reset_public_schema(conn_args, env)
    except OSError as exc:
        os.unlink(tmpfile)
        raise api_error(500, "backup.launch_failed", "Could not launch {tool}: {error}", tool="psql", error=str(exc)) from exc
    except HTTPException:
        os.unlink(tmpfile)
        raise

    try:
        result = subprocess.run(
            ["pg_restore", *conn_args,
             "--clean", "--if-exists", "--no-owner", "--no-privileges",
             # No --single-transaction: pg_dump v17 injects SET transaction_timeout
             # which PostgreSQL 16 does not recognise. Without --single-transaction,
             # pg_restore continues despite this non-critical error.
             tmpfile],
            capture_output=True, env=env,
        )
    except OSError as exc:
        raise api_error(500, "backup.launch_failed", "Could not launch {tool}: {error}", tool="pg_restore", error=str(exc)) from exc
    finally:
        os.unlink(tmpfile)

    if result.returncode != 0:
        stderr_text = result.stderr.decode(errors="replace")
        error_lines = [line for line in stderr_text.splitlines() if "error:" in line.lower()]
        critical = [line for line in error_lines if "transaction_timeout" not in line]
        # Fatal if: critical errors OR non-empty stderr with no known "error:" lines.
        # Otherwise only transaction_timeout (non-critical on PG16): success.
        if critical or (not error_lines and stderr_text.strip()):
            raise api_error(
                500, "backup.restore_failed", "Restore failed: {error}",
                error="\n".join((critical or [stderr_text[:400]])[:5]),
            )
