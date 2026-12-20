# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Generic (series, date, value) time-series storage on top of MacroSeriesPrice — shared by
every feature that stores a daily Yahoo Finance series keyed by an arbitrary string (macro
indicators' region/oil/gold series, country_performance's per-country index/FX series).

Extracted from macro_indicators_service.py, which now imports get_series from here for its
own ratio computation — this module owns nothing region- or ratio-specific.

Reads are cached in memory: the Contexte macro page asks for dozens of full histories at once
and re-reading them from the database was most of its load time. Every write goes through
replace_series_prices, which stores a new version token (SERIES_VERSION_KEY) in the same
transaction; get_series reads that token first and drops the cache when it changed. The
background worker is another process, so the token, not an in-process signal, carries the
change. Only raw series are cached: what is computed from them (ratios, trailing
performance relative to today) stays live.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from types import MappingProxyType
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.macro_indicator import MacroSeriesPrice
from app.models.system_setting import SystemSetting

# Changes whenever any series is written; read by get_series to know its cache is current.
SERIES_VERSION_KEY = "macro.series_version"


class _VersionedSeriesCache:
    """Series read under one version token; reading under another token drops them all."""

    _UNSET = object()

    def __init__(self) -> None:
        self._version: object = self._UNSET
        self._series: dict[str, Mapping[date, float]] = {}

    def get(self, version: str | None, series: str) -> Mapping[date, float] | None:
        if version != self._version:
            self._version = version
            self._series = {}
        return self._series.get(series)

    def put(self, series: str, values: Mapping[date, float]) -> None:
        self._series[series] = values

    def clear(self) -> None:
        self._version = self._UNSET
        self._series = {}


series_cache = _VersionedSeriesCache()


async def _bump_series_version(db: AsyncSession) -> None:
    stmt = insert(SystemSetting).values(key=SERIES_VERSION_KEY, value=uuid4().hex)
    await db.execute(stmt.on_conflict_do_update(index_elements=[SystemSetting.key], set_={"value": stmt.excluded.value}))


async def replace_series_prices(db: AsyncSession, series: str, points: list[tuple[date, float]]) -> None:
    """
    Upserts a full history snapshot for one series. Yahoo's chart endpoint always returns
    the full requested range (never a diff), so replace-on-fetch is correct and simplest —
    it also self-heals against gaps or Yahoo revising past values. Does not commit.
    """
    if not points:
        return
    stmt = insert(MacroSeriesPrice).values(
        [{"series": series, "date": d, "value": v} for d, v in points]
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_macro_series_price",
        set_={"value": stmt.excluded.value},
    )
    await db.execute(stmt)
    await _bump_series_version(db)


async def get_series(db: AsyncSession, series: str) -> Mapping[date, float]:
    """One series' values by date, in date order. Read-only: the mapping is shared by every
    caller until the series changes."""
    version = await db.scalar(select(SystemSetting.value).where(SystemSetting.key == SERIES_VERSION_KEY))
    values = series_cache.get(version, series)
    if values is None:
        result = await db.execute(
            select(MacroSeriesPrice.date, MacroSeriesPrice.value)
            .where(MacroSeriesPrice.series == series)
            .order_by(MacroSeriesPrice.date)
        )
        values = MappingProxyType({row.date: row.value for row in result.all()})
        series_cache.put(series, values)
    return values
