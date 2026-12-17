# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit tests for services/settings_service.py and services/health_service.py, called
directly with db_session (the admin router tests cover them over HTTP)."""
import pytest

from app.services.health_service import database_is_reachable
from app.services.settings_service import delete_setting, get_setting, set_setting


@pytest.mark.asyncio
async def test_set_get_and_delete_setting(db_session):
    key = f"test.setting.{id(db_session)}"
    assert await get_setting(db_session, key) is None

    created = await set_setting(db_session, key, "a")
    await db_session.flush()
    updated = await set_setting(db_session, key, "b")
    assert updated is created
    assert (await get_setting(db_session, key)).value == "b"

    assert await delete_setting(db_session, key) is True
    await db_session.flush()
    assert await get_setting(db_session, key) is None
    assert await delete_setting(db_session, key) is False


@pytest.mark.asyncio
async def test_database_is_reachable(db_session):
    assert await database_is_reachable(db_session) is True
