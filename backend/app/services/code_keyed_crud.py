# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Shared CRUD core for every "code-keyed universe" table in this app — MacroRegion,
CountryPerfConfig, SectorPerfConfig, EquityPremiumConfig all hand-copied the identical
list/create/update/delete shape (validate code via regex + optional extra per-field
validators on create/update, reject a duplicate code, optionally reject deleting the last
remaining row) before being collapsed into this one factory. Each service module exposes
positionally-typed functions on top (the performance universes through
performance_universe.make_universe_config_crud) and only owns the one instantiation call plus
its own regexes/messages; the country-keyed ones share COUNTRY_CODE_RE and its messages below.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Optional

from app.core.errors import ApiError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass
class CodeKeyedCrud:
    list: Callable[[AsyncSession], Awaitable[list[Any]]]
    create: Callable[..., Awaitable[Any]]
    update: Callable[..., Awaitable[Optional[Any]]]
    delete: Callable[[AsyncSession, str], Awaitable[Optional[bool]]]


FieldValidators = dict[str, tuple[re.Pattern[str], Callable[[str], ApiError]]]


@dataclass
class _CodeKeyedOps:
    """The list/create/update/delete operations of one code-keyed table, configured by
    `make_code_keyed_crud` (see its docstring for each field's meaning)."""
    model_cls: type
    code_re: re.Pattern[str]
    invalid_code_message: Callable[[str], ApiError]
    duplicate_message: Callable[[str], ApiError]
    validators: FieldValidators
    last_row_guard_message: Optional[Callable[[], ApiError]]

    def _validate_fields(self, values: dict[str, str]) -> None:
        for name, (pattern, message) in self.validators.items():
            if not pattern.match(values[name]):
                raise message(values[name])

    async def list_all(self, db: AsyncSession) -> list[Any]:
        result = await db.execute(select(self.model_cls).order_by(self.model_cls.code))
        return list(result.scalars().all())

    async def create(self, db: AsyncSession, code: str, **values: str) -> Any:
        """Raises an ApiError on an invalid code/field or a duplicate. Flushes only: the
        router commits (app/api/code_keyed_routes.commit_crud)."""
        if not self.code_re.match(code):
            raise self.invalid_code_message(code)
        self._validate_fields(values)
        if await db.get(self.model_cls, code) is not None:
            raise self.duplicate_message(code)
        obj = self.model_cls(code=code, **values)
        db.add(obj)
        await db.flush()
        return obj

    async def update(self, db: AsyncSession, code: str, **values: str) -> Optional[Any]:
        """`code` is immutable. Returns None if the row doesn't exist. Raises an ApiError on
        an invalid field value."""
        obj = await db.get(self.model_cls, code)
        if obj is None:
            return None
        self._validate_fields(values)
        for name, value in values.items():
            setattr(obj, name, value)
        await db.flush()
        return obj

    async def delete(self, db: AsyncSession, code: str) -> Optional[bool]:
        """Returns None if the row doesn't exist, True on success. Raises an ApiError if
        `last_row_guard_message` is set and this is the last remaining row."""
        obj = await db.get(self.model_cls, code)
        if obj is None:
            return None
        if self.last_row_guard_message is not None:
            total = await db.scalar(select(func.count()).select_from(self.model_cls))
            if total is not None and total <= 1:
                raise self.last_row_guard_message()
        await db.delete(obj)
        await db.flush()
        return True


def make_code_keyed_crud(
    model_cls: type,
    code_re: re.Pattern[str],
    invalid_code_message: Callable[[str], ApiError],
    duplicate_message: Callable[[str], ApiError],
    field_validators: Optional[FieldValidators] = None,
    last_row_guard_message: Optional[Callable[[], ApiError]] = None,
) -> CodeKeyedCrud:
    """
    `model_cls` must have a `code` primary-key column plus whatever other columns the
    caller's own `create`/`update` wrapper passes as keyword args — this factory has no
    opinion on the field list itself, only on the validate/duplicate/guard shape around it.
    `field_validators` (e.g. currency) run identically on both create and update, matching
    every existing service's own behavior. `last_row_guard_message` set means `delete()`
    raises its ApiError instead of deleting when it's the only remaining row. Each message
    callable builds the coded ApiError (400) raised for that case.
    """
    ops = _CodeKeyedOps(
        model_cls=model_cls,
        code_re=code_re,
        invalid_code_message=invalid_code_message,
        duplicate_message=duplicate_message,
        validators=field_validators or {},
        last_row_guard_message=last_row_guard_message,
    )
    return CodeKeyedCrud(list=ops.list_all, create=ops.create, update=ops.update, delete=ops.delete)



# The country-keyed universes (country and bond performance, equity premium) share their code
# shape and messages.
COUNTRY_CODE_RE = re.compile(r"^[a-z]{2,3}$")


def invalid_country_code(code: str) -> ApiError:
    return ApiError(
        400, "indicators.invalid_country_code", "Invalid country code: '{code}' (lowercase letters, 2-3 chars)", code=code,
    )


def country_exists(code: str) -> ApiError:
    return ApiError(400, "indicators.country_exists", "Country '{code}' already exists", code=code)
