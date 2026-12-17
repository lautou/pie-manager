# SPDX-License-Identifier: AGPL-3.0-or-later
"""Key/value system settings (`system_settings`), read and written from Configuration générale.

The functions stage changes only: the caller (the admin router) owns the commit."""
from __future__ import annotations

from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.system_setting import SystemSetting


async def get_setting(db: AsyncSession, key: str) -> Optional[SystemSetting]:
    """The setting stored under `key`, or None."""
    result = await db.execute(select(SystemSetting).where(SystemSetting.key == key))
    return result.scalar_one_or_none()


async def set_setting(db: AsyncSession, key: str, value: str) -> SystemSetting:
    """Stores `value` under `key`, updating the existing setting or adding a new one."""
    setting = await get_setting(db, key)
    if setting:
        setting.value = value
    else:
        setting = SystemSetting(key=key, value=value)
        db.add(setting)
    return setting


async def delete_setting(db: AsyncSession, key: str) -> bool:
    """Deletes the setting stored under `key`. Returns whether one existed."""
    setting = await get_setting(db, key)
    if not setting:
        return False
    await db.delete(setting)
    return True
