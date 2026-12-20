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


from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bond_performance import BondPerfConfig
from app.services.code_keyed_crud import COUNTRY_CODE_RE, country_exists, invalid_country_code
from app.services.performance_universe import (
    PerformanceUniverse,
    UniversePerformanceResult,
    compute_universe_performance,
    make_universe_config_crud,
)


# ---------------------------------------------------------------------------
# Bond-market CRUD — user-managed leaderboard universe. No "last remaining row" guard,
# same as CountryPerfConfig/SectorPerfConfig — an emptied-out universe simply yields an
# empty chart, a valid (if degenerate) state.
# ---------------------------------------------------------------------------

_bond_crud = make_universe_config_crud(
    model_cls=BondPerfConfig,
    code_re=COUNTRY_CODE_RE,
    invalid_code_message=invalid_country_code,
    duplicate_message=country_exists,
)

list_bond_configs = _bond_crud.list
create_bond_config = _bond_crud.create
update_bond_config = _bond_crud.update
delete_bond_config = _bond_crud.delete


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
