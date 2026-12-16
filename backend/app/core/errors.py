# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Error responses the frontend can translate.

Every user-facing error carries `detail = {"code", "message", "params"}`:
- `code` is `<area>.<snake_case>`, the key the frontend looks up under `apiErrors.` in its
  locale files (`frontend/src/i18n/locales/{fr,en}.json`);
- `message` is the English sentence, shown when the frontend has no translation;
- `params` fill the `{{name}}` placeholders of the translation (raw technical text, e.g. a
  pg_dump stderr, goes in a param, never in the code).

`message` is a template: `{name}` placeholders are filled from `params` (positional-only
arguments, so a param may itself be called `code` or `message`). A guard test
(`tests/test_api_error_codes.py`) checks that every code literal passed to `api_error`,
`ApiError` or `PydanticCustomError` in `app/` exists in both locale files.
"""
from __future__ import annotations

from typing import Any

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse


def error_detail(code: str, message: str, /, **params: Any) -> dict[str, Any]:
    """The `detail` payload of an error response."""
    return {"code": code, "message": message.format(**params), "params": params}


def api_error(status_code: int, code: str, message: str, /, **params: Any) -> HTTPException:
    """An HTTPException carrying a coded detail, for routers and services already speaking HTTP."""
    return HTTPException(status_code=status_code, detail=error_detail(code, message, **params))


class ApiError(Exception):
    """A domain error with a client-facing code, for code that shouldn't build an HTTPException
    itself. `api_error_handler` turns it into the same JSON as `api_error`."""

    def __init__(self, status_code: int, code: str, message: str, /, **params: Any) -> None:
        self.status_code = status_code
        self.detail = error_detail(code, message, **params)
        super().__init__(self.detail["message"])


async def api_error_handler(_request: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
