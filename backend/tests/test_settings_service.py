# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit tests for services/settings_service.py and services/health_service.py, called
directly with db_session (the admin router tests cover them over HTTP)."""

import pytest

from app.services import settings_service
from app.services.health_service import database_is_reachable
from app.services.settings_service import delete_setting, get_setting, set_setting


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


async def test_database_is_reachable(db_session):
    assert await database_is_reachable(db_session) is True


@pytest.mark.parametrize("stored, positive, expected", [
    (None, False, 1.5),          # unset
    ("2.25", False, 2.25),
    ("-1", False, -1.0),         # negative allowed unless positive
    ("-1", True, 1.5),
    ("0", True, 1.5),
    ("abc", False, 1.5),         # unparsable
    ("inf", False, 1.5),         # not finite
])
async def test_get_float_setting(db_session, stored, positive, expected):
    if stored is not None:
        await settings_service.set_setting(db_session, "test.float", stored)
        await db_session.flush()
    assert await settings_service.get_float_setting(db_session, "test.float", 1.5, positive=positive) == expected


@pytest.mark.parametrize("stored, positive, expected", [
    (None, False, 4), ("12", True, 12), ("0", True, 4), ("1.5", False, 4),
])
async def test_get_int_setting(db_session, stored, positive, expected):
    if stored is not None:
        await settings_service.set_setting(db_session, "test.int", stored)
        await db_session.flush()
    assert await settings_service.get_int_setting(db_session, "test.int", 4, positive=positive) == expected
