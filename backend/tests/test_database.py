# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for app/core/database.py.

The get_db() function is an async generator:

    async def get_db() -> AsyncSession:
        async with AsyncSessionLocal() as session:
            yield session

The body of get_db() is not exercised by the
conftest override (which short-circuits the dependency), so we call the
generator directly here.
"""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db, Base  # noqa: F401 — registers models


@pytest.mark.asyncio
async def test_get_db_yields_async_session():
    """
    Calling get_db() directly exercises its body:
      - async with AsyncSessionLocal() as session:
      - yield session

    We iterate the generator, verify we get an AsyncSession, then close it.
    """
    gen = get_db()
    session = await gen.__anext__()
    try:
        assert isinstance(session, AsyncSession), (
            f"Expected AsyncSession, got {type(session)}"
        )
    finally:
        # Close the generator (triggers the finally / context-manager cleanup).
        await gen.aclose()


@pytest.mark.asyncio
async def test_get_db_session_is_usable():
    """
    The yielded session should be usable (not already closed).
    We run a trivial no-op execute to confirm it is alive.
    """
    from sqlalchemy import text

    gen = get_db()
    session = await gen.__anext__()
    try:
        result = await session.execute(text("SELECT 1"))
        assert result.scalar_one() == 1
    finally:
        await gen.aclose()
