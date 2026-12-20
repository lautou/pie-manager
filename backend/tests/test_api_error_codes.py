# SPDX-License-Identifier: AGPL-3.0-or-later
"""Every error code raised in app/ must be translated in every frontend locale file, with
only the placeholders the backend actually sends (a missing key would show the English
fallback, an unknown placeholder would render as raw `{{name}}` text)."""
import ast
import json
import re
from pathlib import Path

import pytest
from fastapi import HTTPException

from app.core.errors import ApiError, api_error, api_error_handler, error_detail

APP_DIR = Path(__file__).resolve().parents[1] / "app"
LOCALES_DIR = Path(__file__).resolve().parents[2] / "frontend" / "src" / "i18n" / "locales"
# Every locale file the frontend ships, so a new language is checked without editing this test.
LANGS = sorted(path.stem for path in LOCALES_DIR.glob("*.json"))
CODE_RE = re.compile(r"^[a-z]+\.[a-z_]+$")
# Callables taking an error code.
CODED_CALLS = {"api_error", "ApiError", "error_detail", "PydanticCustomError"}


def _call_name(node: ast.Call) -> str | None:
    func = node.func
    return func.id if isinstance(func, ast.Name) else func.attr if isinstance(func, ast.Attribute) else None


def _params(node: ast.Call, name: str) -> set[str]:
    if name == "PydanticCustomError":
        ctx = node.args[2] if len(node.args) > 2 else None
        return {k.value for k in ctx.keys} if isinstance(ctx, ast.Dict) else set()
    return {kw.arg for kw in node.keywords if kw.arg}


def scan_codes() -> list[tuple[str, set[str], str]]:
    """(code, params sent, file:line) for every coded call in app/."""
    found = []
    for path in sorted(APP_DIR.rglob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(), str(path))):
            if not isinstance(node, ast.Call) or (name := _call_name(node)) not in CODED_CALLS:
                continue
            for arg in node.args:
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str) and CODE_RE.match(arg.value):
                    found.append((arg.value, _params(node, name), f"{path.relative_to(APP_DIR)}:{node.lineno}"))
    return found


def _locale(lang: str) -> dict:
    return json.loads((LOCALES_DIR / f"{lang}.json").read_text())["apiErrors"]


def _lookup(tree: dict, code: str) -> str | None:
    node = tree
    for part in code.split("."):
        node = node.get(part) if isinstance(node, dict) else None
    return node if isinstance(node, str) else None


def test_the_scan_finds_the_codes():
    codes = {code for code, _, _ in scan_codes()}
    assert len(codes) > 50
    assert {"broker.not_found", "broker.invalid_currency", "indicators.unknown_region"} <= codes
    # Bulk import row errors and warnings (error_detail calls, not raised).
    assert {"import.invalid_sens", "import.ttf_not_eligible", "import.linked_fee_orphan"} <= codes


def test_the_locale_files_are_found():
    assert {"fr", "en", "es"} <= set(LANGS)


@pytest.mark.parametrize("lang", LANGS)
def test_every_code_is_translated_with_known_placeholders(lang):
    translations = _locale(lang)
    problems = []
    for code, params, where in scan_codes():
        text = _lookup(translations, code)
        if text is None:
            problems.append(f"{where}: apiErrors.{code} missing")
            continue
        unknown = set(re.findall(r"\{\{\s*(\w+)\s*\}\}", text)) - params
        if unknown:
            problems.append(f"{where}: apiErrors.{code} uses {sorted(unknown)}, not sent")
    assert problems == []


def test_no_translation_is_left_without_a_code():
    used = {code for code, _, _ in scan_codes()}

    def leaves(tree, prefix=""):
        for key, value in tree.items():
            path = f"{prefix}.{key}" if prefix else key
            yield from leaves(value, path) if isinstance(value, dict) else [path]

    assert sorted(set(leaves(_locale("en"))) - used) == []


def test_error_detail_fills_the_message_template():
    assert error_detail("x.y", "Fee {ticker} is wrong", ticker="T") == {
        "code": "x.y", "message": "Fee T is wrong", "params": {"ticker": "T"},
    }


def test_error_detail_joins_a_list_of_details_into_the_message():
    """A param holding coded details (an import row's errors) keeps them as-is for the frontend
    and fills the English template with their messages; any other list stays untouched."""
    items = [error_detail("a.b", "First"), error_detail("a.c", "Second")]
    assert error_detail("x.y", "Row: {errors}", errors=items) == {
        "code": "x.y", "message": "Row: First; Second", "params": {"errors": items},
    }
    assert error_detail("x.y", "{values}", values=[1, 2])["message"] == "[1, 2]"


def test_api_error_is_an_http_exception():
    exc = api_error(409, "pool.ticker_taken", "Ticker '{ticker}' taken", ticker="A")
    assert isinstance(exc, HTTPException)
    assert (exc.status_code, exc.detail["message"]) == (409, "Ticker 'A' taken")


async def test_api_error_handler_renders_the_same_detail():
    exc = ApiError(400, "import.missing_sheet", "No sheet")
    assert str(exc) == "No sheet"
    response = await api_error_handler(None, exc)
    assert response.status_code == 400
    assert json.loads(response.body) == {"detail": {"code": "import.missing_sheet", "message": "No sheet", "params": {}}}


async def test_a_custom_validator_error_carries_its_code_in_the_422_list(client):
    r = await client.post("/api/brokers/", json={"name": "Bad currency", "currency": "EURO"})
    assert r.status_code == 422
    (item,) = r.json()["detail"]
    assert (item["type"], item["ctx"], item["msg"]) == (
        "broker.invalid_currency", {"value": "EURO"}, "'EURO' is not a 3-letter currency code",
    )


async def test_a_domain_error_reaches_the_client_as_a_coded_detail(client):
    r = await client.post("/api/indicators/regions", json={
        "code": "BAD!", "label": "x", "equity_ticker": "x", "bond_ticker": "x", "equity_label": "x", "bond_label": "x",
    })
    assert r.status_code == 400
    assert r.json()["detail"] == {
        "code": "indicators.invalid_region_code",
        "message": "Invalid region code: 'BAD!' (lowercase letters/digits/underscore, 2-20 chars)",
        "params": {"code": "BAD!"},
    }
