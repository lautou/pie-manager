# SPDX-License-Identifier: AGPL-3.0-or-later
"""Liveness probe behind GET /api/admin/health (HAProxy active health check)."""
from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def database_is_reachable(db: AsyncSession) -> bool:
    """Whether the database answers a trivial query."""
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        return False
    return True
