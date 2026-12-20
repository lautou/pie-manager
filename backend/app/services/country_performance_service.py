# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Country stock-market performance leaderboard: DB-only helpers (no HTTP) for the curated
country universe CRUD and the trailing-1-year, EUR-adjusted Top-N ranking shown on the
"Performance des marchés" tab of the Indicateurs page.

Split from app/tasks/country_performance.py the same way macro_indicators_service.py is
split from tasks/macro_indicators.py: this module owns DB reads/writes and the Top-N setting,
the task module owns the Yahoo HTTP fetching and PgQueuer scheduling. The ranking computation
itself is the generic performance_universe.compute_universe_performance (shared with the
sector and bond universes), called with this universe's Top N.

Deliberately NOT a variant of macro_indicators_service.compute_ratio_indicator — that
function computes a continuous rebased ratio between two inner-joined series (for a line
chart with a moving average); this one only needs two point-in-time snapshots per country
(now and ~1 year ago) to rank a leaderboard, so the computation shape is unrelated.
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.country_performance import CountryPerfConfig
from app.services.code_keyed_crud import COUNTRY_CODE_RE, country_exists, invalid_country_code
from app.services.settings_service import get_int_setting
from app.services.performance_universe import (
    PerformanceUniverse,
    UniversePerformanceResult,
    compute_universe_performance,
    make_universe_config_crud,
)


DEFAULT_TOP_N = 15
TOP_N_SETTING_KEY = "country_perf.top_n"

# ---------------------------------------------------------------------------
# Country CRUD — user-managed leaderboard universe. No "last remaining row" guard, unlike
# MacroRegion's CRUD — an emptied-out universe simply yields an empty leaderboard, a valid
# (if degenerate) state, not a broken page.
# ---------------------------------------------------------------------------

_country_crud = make_universe_config_crud(
    model_cls=CountryPerfConfig,
    code_re=COUNTRY_CODE_RE,
    invalid_code_message=invalid_country_code,
    duplicate_message=country_exists,
)

list_country_configs = _country_crud.list
create_country_config = _country_crud.create
update_country_config = _country_crud.update
delete_country_config = _country_crud.delete


# ---------------------------------------------------------------------------
# Top-N setting
# ---------------------------------------------------------------------------

async def get_top_n(db: AsyncSession) -> int:
    """Reads country_perf.top_n from SystemSetting, falling back to DEFAULT_TOP_N when
    unset, unparsable, or non-positive."""
    return await get_int_setting(db, TOP_N_SETTING_KEY, DEFAULT_TOP_N, positive=True)


# ---------------------------------------------------------------------------
# Ranking
# ---------------------------------------------------------------------------

class CountryPerformanceResult(UniversePerformanceResult):
    pass


COUNTRY_UNIVERSE = PerformanceUniverse(series_key_template="country_{code}_equity", result_cls=CountryPerformanceResult)


async def compute_country_performance(
    db: AsyncSession, top_n: Optional[int] = None,
) -> list[CountryPerformanceResult]:
    """
    Ranks every configured country by trailing-1-year, EUR-adjusted performance and returns
    only the top `top_n` (best performers), sorted ascending (worst of the top group first,
    best last) for the bar chart's left-to-right display.

    perf_pct = (index_latest * fx_latest) / (index_anchor * fx_anchor) - 1) * 100 —
    multiplicative, never additive: a market's local-currency move and its FX move against
    EUR compound, they don't simply add. A country whose currency is EUR skips the FX
    factor entirely (factor = 1.0). FX series are shared across countries with the same
    currency (fx_{currency}), fetched from get_series at most once per currency.

    A country with insufficient/stale index or FX history (no snapshot within
    ASOF_TOLERANCE_DAYS of "today" or of "~1 year ago") is excluded from the ranking rather
    than distorting it with a guessed value. If fewer than top_n countries have valid data,
    fewer are returned — no padding.
    """
    configs = await list_country_configs(db)
    if not configs:
        return []
    if top_n is None:
        top_n = await get_top_n(db)

    return await compute_universe_performance(db, COUNTRY_UNIVERSE, configs, top_n=top_n)
