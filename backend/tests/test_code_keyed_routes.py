# SPDX-License-Identifier: AGPL-3.0-or-later
"""The code-keyed CRUD's transaction boundary: the service flushes, the router helper
(app/api/code_keyed_routes.commit_crud) commits."""
import re
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.code_keyed_routes import commit_crud
from app.core.errors import ApiError
from app.services.code_keyed_crud import make_code_keyed_crud


class _Row:
    def __init__(self, code, **values):
        self.code = code
        self.__dict__.update(values)


def _crud():
    return make_code_keyed_crud(
        model_cls=_Row, code_re=re.compile(r"^[a-z]+$"),
        invalid_code_message=lambda code: ApiError(400, "x.invalid", "bad {code}", code=code),
        duplicate_message=lambda code: ApiError(400, "x.duplicate", "dup {code}", code=code),
    )


def _db():
    db = AsyncMock()
    db.add = MagicMock()
    return db


@pytest.mark.parametrize("call", [
    lambda crud, db: crud.create(db, "new", label="L"),
    lambda crud, db: crud.update(db, "old", label="L2"),
    lambda crud, db: crud.delete(db, "old"),
])
async def test_the_service_flushes_and_never_commits(call):
    """"new" doesn't exist yet, "old" does."""
    db = _db()
    db.get.side_effect = lambda model, code: None if code == "new" else _Row("old", label="L")
    await call(_crud(), db)
    db.flush.assert_awaited_once()
    db.commit.assert_not_awaited()


async def test_commit_crud_commits_and_refreshes_a_returned_row():
    db, row = _db(), _Row("a")
    assert await commit_crud(db, AsyncMock(return_value=row)()) is row
    db.commit.assert_awaited_once()
    db.refresh.assert_awaited_once_with(row)


async def test_commit_crud_commits_a_delete_without_refreshing():
    db = _db()
    assert await commit_crud(db, AsyncMock(return_value=True)(), {"code": "x.unknown"}) is True
    db.commit.assert_awaited_once()
    db.refresh.assert_not_awaited()


async def test_commit_crud_unknown_code_is_a_404_without_commit():
    db = _db()
    with pytest.raises(HTTPException) as exc:
        await commit_crud(db, AsyncMock(return_value=None)(), {"code": "x.unknown"})
    assert exc.value.status_code == 404
    db.commit.assert_not_awaited()
