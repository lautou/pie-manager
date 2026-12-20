# SPDX-License-Identifier: AGPL-3.0-or-later
"""The GitHub-release update status (issue #113): the running version, the cached result of
the last release check (app/tasks/github_update.py refreshes it every 6h), and the verdict
comparing the two.

Only the "what's the latest GitHub release" half is cached, in the `github_update.cache`
setting; the comparison against the running version is always computed live, so the reported
status is right immediately after an app upgrade rather than stale until the next check.
"""
from __future__ import annotations

import json
import os
import re

from sqlalchemy.ext.asyncio import AsyncSession

from app.services import settings_service

CACHE_KEY = "github_update.cache"


def get_current_version() -> str:
    """INSTALLER_VERSION (set by the installer via .env), then APP_VERSION, else "UNKNOWN".
    GET /api/admin/version and the update status both read it here."""
    return os.getenv("INSTALLER_VERSION") or os.getenv("APP_VERSION") or "UNKNOWN"


def parse_semver(value: str) -> tuple[int, int, int] | None:
    match = re.match(r"^v?(\d+)\.(\d+)\.(\d+)", value)
    if not match:
        return None
    a, b, c = match.groups()
    return (int(a), int(b), int(c))


async def read_update_cache(db: AsyncSession) -> dict | None:
    """The last release check's result, None before the first one."""
    setting = await settings_service.get_setting(db, CACHE_KEY)
    return json.loads(setting.value) if setting else None


async def write_update_cache(db: AsyncSession, data: dict) -> None:
    """Stages the release check's result; the caller commits."""
    await settings_service.set_setting(db, CACHE_KEY, json.dumps(data))


async def compute_github_update_status(db: AsyncSession) -> dict:
    """Backs GET /api/admin/github-update-status. current_version is always read live (never
    cached) so an upgrade is reflected immediately, not just after the next scheduled check."""
    cached = await read_update_cache(db)
    current_version = get_current_version()

    if not cached or not cached.get("latest_version"):
        error = cached.get("error") if cached else None
        return {
            "status": "error" if error else "never",
            "current_version": current_version,
            "latest_version": None,
            "release_url": None,
            "checked_at": cached.get("checked_at") if cached else None,
            "error": error,
        }

    current_tuple = parse_semver(current_version)
    latest_tuple = parse_semver(cached["latest_version"])
    if current_tuple is None or latest_tuple is None:
        status = "error"
        error = f"Cannot compare versions: current={current_version!r}, latest={cached['latest_version']!r}"
    else:
        status = "update_available" if latest_tuple > current_tuple else "up_to_date"
        error = None

    return {
        "status": status,
        "current_version": current_version,
        "latest_version": cached["latest_version"],
        "release_url": cached["release_url"],
        "checked_at": cached["checked_at"],
        "error": error,
    }
