# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Sovereign bond market performance daily refresh — runs once a day via PgQueuer (see
app/tasks/pgq_app.py). Thin wrapper over the generic
app/tasks/performance_universe_refresh.py (shared Yahoo fetch, trailing ~1-year window,
per-currency FX dedup), keeping the `_run_bond_performance_refresh` name pgq_app imports.
"""

from app.services.bond_performance_service import BOND_UNIVERSE, list_bond_configs
from app.tasks.performance_universe_refresh import HISTORY_WINDOW_DAYS, run_performance_universe_refresh  # noqa: F401


async def _run_bond_performance_refresh() -> dict:
    # list_bond_configs is resolved from this module's globals at call time, so tests can
    # still patch app.tasks.bond_performance.list_bond_configs.
    return await run_performance_universe_refresh(BOND_UNIVERSE, list_bond_configs)
