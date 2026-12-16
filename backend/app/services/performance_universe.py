# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Generic trailing-1-year, EUR-adjusted performance computation for a code-keyed universe
(country equity indices, sectors/asset classes, sovereign bonds) — the computation side of the
same collapse `code_keyed_crud.py` did for CRUD. Each universe's service module keeps its own
thin, identically-named wrapper (`compute_country_performance`, `compute_sector_performance`,
`compute_bond_performance`) on top of `compute_universe_performance`, so routers and tests
still import the exact same names.

A universe is described by a `PerformanceUniverse` (its `macro_series_prices` series-key
template and its result dataclass). FX series follow the single shared `fx_{currency}` /
`{CCY}EUR=X` convention (`fx_series_key`/`fx_ticker`), deduped per currency across every
universe that uses them. The per-row math (as-of lookup, multiplicative FX factor) stays in
performance_math.py.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Optional, Protocol, Sequence

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.macro_series_price_service import get_series
from app.services.performance_math import ASOF_TOLERANCE_DAYS, TRAILING_WINDOW_DAYS, compute_trailing_performance


class PerformanceConfigRow(Protocol):
    """The columns every *PerfConfig model (CountryPerfConfig, SectorPerfConfig,
    BondPerfConfig) shares and this module reads."""
    code: str
    label: str
    index_ticker: str
    currency: str
    index_label: str


@dataclass
class UniversePerformanceResult:
    code: str
    label: str
    currency: str
    perf_pct: float
    latest_date: date
    anchor_date: date
    index_label: str


@dataclass(frozen=True)
class PerformanceUniverse:
    """Per-universe parameters: `series_key_template` is formatted with the row's `code`
    (e.g. "country_{code}_equity"), `result_cls` is the universe's own result dataclass."""
    series_key_template: str
    result_cls: type[UniversePerformanceResult]

    def series_key(self, code: str) -> str:
        return self.series_key_template.format(code=code)


def fx_series_key(currency: str) -> str:
    """Shared FX-to-EUR series key, one per distinct non-EUR currency."""
    return f"fx_{currency.lower()}"


def fx_ticker(currency: str) -> str:
    """Yahoo FX-to-EUR ticker, same f"{CCY}EUR=X" convention as portfolio forex positions."""
    return f"{currency}EUR=X"


async def compute_universe_performance(
    db: AsyncSession,
    universe: PerformanceUniverse,
    configs: Sequence[PerformanceConfigRow],
    top_n: Optional[int] = None,
) -> list[UniversePerformanceResult]:
    """
    Trailing-1-year, EUR-adjusted performance for every row of `configs`, sorted ascending
    for the bar chart's left-to-right display. A row with insufficient/stale index or FX
    history (no snapshot within ASOF_TOLERANCE_DAYS of "today" or "~1 year ago") is excluded
    rather than distorting the chart with a guessed value. EUR rows skip the FX factor; each
    non-EUR currency's FX series is read at most once.

    With `top_n` given, every row is ranked best-first and only the top `top_n` are kept
    (fewer if fewer have valid data — no padding) before the ascending re-sort. With
    `top_n=None`, every valid row is returned.
    """
    today = date.today()
    anchor_target = today - timedelta(days=TRAILING_WINDOW_DAYS)
    fx_cache: dict[str, dict[date, float]] = {}
    results: list[UniversePerformanceResult] = []

    for cfg in configs:
        index_series = await get_series(db, universe.series_key(cfg.code))

        fx_series = None
        if cfg.currency != "EUR":
            if cfg.currency not in fx_cache:
                fx_cache[cfg.currency] = await get_series(db, fx_series_key(cfg.currency))
            fx_series = fx_cache[cfg.currency]

        perf = compute_trailing_performance(index_series, fx_series, today, anchor_target, ASOF_TOLERANCE_DAYS)
        if perf is None:
            continue

        results.append(universe.result_cls(
            code=cfg.code, label=cfg.label, currency=cfg.currency,
            perf_pct=perf.perf_pct, latest_date=perf.latest_date, anchor_date=perf.anchor_date,
            index_label=cfg.index_label,
        ))

    if top_n is None:
        results.sort(key=lambda r: r.perf_pct)  # ascending only — no Top-N to select first
        return results

    results.sort(key=lambda r: r.perf_pct, reverse=True)  # rank all, best first
    top = results[:top_n]
    top.sort(key=lambda r: r.perf_pct)  # re-sort ascending for chart display
    return top
