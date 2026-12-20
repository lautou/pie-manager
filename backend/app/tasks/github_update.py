# SPDX-License-Identifier: AGPL-3.0-or-later
"""
GitHub-release update check (issue #113) — scheduled via app/tasks/pgq_app.py, every 6h.

The frontend (frontend/src/api/queries.ts's useGitHubUpdateStatus) has always called
GET /api/admin/github-update-status, fully tested end to end on that side, but the backend
never implemented the route — confirmed via grep, zero matches anywhere in this app before
this file existed.

Design: only the "what's the latest GitHub release" half is cached (via SystemSetting,
refreshed periodically by run_github_update_check below) — the comparison against the
currently-running version is always computed live in
app/services/github_update_service.compute_github_update_status, so the reported status is
correct immediately after an app upgrade rather than stale until the next 6h tick. A failed check (network error, GitHub API down) never overwrites a previously
successful latest_version/release_url — it only records the error, so a transient hiccup
can't regress a working badge back into an 'error' state.

lautou/pie-manager is a public repository, so the unauthenticated GitHub API is used
directly — no token, no rate-limit concern at a once-per-6h check frequency (well under the
60 requests/hour unauthenticated cap). An early version stored an optional token in the
`github_api_token` setting; nothing ever read it and migration ff55aa66bb77 deletes it.
"""

from datetime import datetime, timezone

import httpx

from app.services.github_update_service import read_update_cache, write_update_cache
from app.tasks.refresh_common import task_session

GITHUB_RELEASES_URL = "https://api.github.com/repos/lautou/pie-manager/releases/latest"


async def _fetch_latest_release() -> tuple[str, str]:
    """Returns (version_without_v_prefix, release_url). Raises on any failure — callers
    decide how to degrade (see run_github_update_check)."""
    async with httpx.AsyncClient() as client:
        resp = await client.get(
            GITHUB_RELEASES_URL, timeout=10.0, headers={"Accept": "application/vnd.github+json"},
        )
        resp.raise_for_status()
        data = resp.json()
    return data["tag_name"].lstrip("v"), data["html_url"]


async def run_github_update_check() -> None:
    """Scheduled every 6h by app/tasks/pgq_app.py, on its own short-lived session
    (refresh_common.task_session) like every other task."""
    async with task_session() as db:
        cached = await read_update_cache(db) or {}
        checked_at = datetime.now(timezone.utc).isoformat()
        try:
            latest_version, release_url = await _fetch_latest_release()
        except Exception as exc:
            cached.setdefault("latest_version", None)
            cached.setdefault("release_url", None)
            cached["error"] = str(exc)[:200]
        else:
            cached.update({"latest_version": latest_version, "release_url": release_url, "error": None})
        cached["checked_at"] = checked_at
        await write_update_cache(db, cached)
        await db.commit()
