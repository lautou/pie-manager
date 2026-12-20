# SPDX-License-Identifier: AGPL-3.0-or-later
"""Router side of the code-keyed universes' CRUD (app/services/code_keyed_crud.py): the 404
and the transaction boundary, shared by the indicators, country/sector/bond performance and
equity premium routers."""
from __future__ import annotations

from typing import Any, Awaitable, Optional

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession


async def commit_crud(db: AsyncSession, call: Awaitable[Any], not_found_detail: Optional[dict] = None) -> Any:
    """Awaits a `CodeKeyedCrud` call (it only flushes), then commits. With `not_found_detail`
    (a coded detail, see app/core/errors.py), a `None` result (unknown code on update/delete)
    becomes a 404. An invalid field, duplicate code or last-row guard is already an ApiError
    (400) raised by the call. A returned row is refreshed after the commit."""
    result = await call
    if not_found_detail is not None and result is None:
        raise HTTPException(status_code=404, detail=not_found_detail)
    await db.commit()
    if result is not None and not isinstance(result, bool):
        await db.refresh(result)
    return result
