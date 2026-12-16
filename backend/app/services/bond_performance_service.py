# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Sovereign bond market performance leaderboard: DB-only helpers (no HTTP) for the curated
bond-market universe CRUD and the trailing-1-year, EUR-adjusted performance shown on the
"Performance obligataire" tab of the Indicateurs page.

Structurally identical to sector_performance_service.py: no Top-N truncation (the universe
is already curated down to countries with confirmed working Yahoo price history — see
.claude/rules/macro-indicators.md's "Sovereign bond performance" section), every configured
row that has valid data is returned, sorted ascending for the chart's left-to-right display.
"""
from __future__ import annotations

import re
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bond_performance import BondPerfConfig
from app.services.code_keyed_crud import make_code_keyed_crud
from app.core.errors import ApiError
from app.services.performance_math import ASOF_TOLERANCE_DAYS, TRAILING_WINDOW_DAYS  # noqa: F401
from app.services.performance_universe import (
    PerformanceUniverse,
    UniversePerformanceResult,
    compute_universe_performance,
)

_BOND_CODE_RE = re.compile(r"^[a-z]{2,3}$")
_CURRENCY_RE = re.compile(r"^[A-Z]{3}$")


# ---------------------------------------------------------------------------
# Bond-market CRUD — user-managed leaderboard universe. No "last remaining row" guard,
# same as CountryPerfConfig/SectorPerfConfig — an emptied-out universe simply yields an
# empty chart, a valid (if degenerate) state.
# ---------------------------------------------------------------------------

_bond_crud = make_code_keyed_crud(
    model_cls=BondPerfConfig,
    code_re=_BOND_CODE_RE,
    invalid_code_message=lambda code: ApiError(
        400, "indicators.invalid_country_code", "Invalid country code: '{code}' (lowercase letters, 2-3 chars)", code=code,
    ),
    duplicate_message=lambda code: ApiError(
        400, "indicators.country_exists", "Country '{code}' already exists", code=code,
    ),
    field_validators={
        "currency": (_CURRENCY_RE, lambda v: ApiError(
            400, "indicators.invalid_currency", "Invalid currency: '{value}' (uppercase ISO 4217, 3 letters)", value=v,
        )),
    },
)


async def list_bond_configs(db: AsyncSession) -> list[BondPerfConfig]:
    return await _bond_crud.list(db)


async def create_bond_config(
    db: AsyncSession, code: str, label: str, index_ticker: str, currency: str, index_label: str,
) -> BondPerfConfig:
    return await _bond_crud.create(
        db, code, label=label, index_ticker=index_ticker, currency=currency, index_label=index_label,
    )


async def update_bond_config(
    db: AsyncSession, code: str, label: str, index_ticker: str, currency: str, index_label: str,
) -> Optional[BondPerfConfig]:
    """`code` is immutable — it's the macro_series_prices series-key suffix."""
    return await _bond_crud.update(
        db, code, label=label, index_ticker=index_ticker, currency=currency, index_label=index_label,
    )


async def delete_bond_config(db: AsyncSession, code: str) -> Optional[bool]:
    return await _bond_crud.delete(db, code)


# ---------------------------------------------------------------------------
# Performance
# ---------------------------------------------------------------------------

class BondPerformanceResult(UniversePerformanceResult):
    pass


BOND_UNIVERSE = PerformanceUniverse(series_key_template="bond_{code}_govt", result_cls=BondPerformanceResult)


async def compute_bond_performance(db: AsyncSession) -> list[BondPerformanceResult]:
    """
    Trailing-1-year, EUR-adjusted performance for every configured bond-market row — no
    Top-N truncation, sorted ascending for the bar chart's left-to-right display. A row with
    insufficient/stale price or FX history is excluded rather than distorting the chart with
    a guessed value. Delegates to the generic
    performance_universe.compute_universe_performance (per-row math in performance_math.py).
    """
    return await compute_universe_performance(db, BOND_UNIVERSE, await list_bond_configs(db))
