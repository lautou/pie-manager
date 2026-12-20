# SPDX-License-Identifier: AGPL-3.0-or-later
"""Key/value system settings (`system_settings`), read and written from Configuration générale.

The functions stage changes only: the caller (the admin router) owns the commit."""
from __future__ import annotations

import math
from collections.abc import Callable
from typing import Optional, TypeVar

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.system_setting import SystemSetting


async def get_setting(db: AsyncSession, key: str) -> Optional[SystemSetting]:
    """The setting stored under `key`, or None."""
    result = await db.execute(select(SystemSetting).where(SystemSetting.key == key))
    return result.scalar_one_or_none()


_Number = TypeVar("_Number", int, float)


async def _number_setting(
    db: AsyncSession, key: str, default: _Number, parse: Callable[[str], _Number], positive: bool,
) -> _Number:
    setting = await get_setting(db, key)
    if setting is None:
        return default
    try:
        value = parse(setting.value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(value) or (positive and value <= 0):
        return default
    return value


async def get_float_setting(db: AsyncSession, key: str, default: float, *, positive: bool = False) -> float:
    """The setting under `key` as a float; `default` when it is unset, not a finite number, or
    (with `positive`) not above 0. A bad value typed in Configuration générale never fails the
    page reading it."""
    return await _number_setting(db, key, default, float, positive)


async def get_int_setting(db: AsyncSession, key: str, default: int, *, positive: bool = False) -> int:
    """The setting under `key` as an int, with the same fallbacks as get_float_setting."""
    return await _number_setting(db, key, default, int, positive)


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
