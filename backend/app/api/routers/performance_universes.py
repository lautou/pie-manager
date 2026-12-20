# SPDX-License-Identifier: AGPL-3.0-or-later
"""The three trailing-1-year, EUR-adjusted performance universes of the Indicateurs page,
mounted at /api/indicators like indicators.py: the country equity leaderboard (Top N),
sectors/asset classes and sovereign bonds. Same columns, same response shape, one router each
built by `make_universe_router`; the services hold the CRUD and the computation."""
from __future__ import annotations

from datetime import date

from pydantic import BaseModel

from app.core.errors import error_detail
from app.api.universe_routes import UniverseRoutes, make_universe_router, unknown_country
from app.services import bond_performance_service as bond
from app.services import country_performance_service as country
from app.services import sector_performance_service as sector


class PerformanceOut(BaseModel):
    code: str
    label: str
    currency: str
    perf_pct: float
    latest_date: date
    anchor_date: date
    index_label: str


class PerfConfigUpdate(BaseModel):
    label: str
    index_ticker: str
    currency: str
    index_label: str


class PerfConfigCreate(PerfConfigUpdate):
    code: str


class PerfConfigOut(PerfConfigCreate):
    model_config = {"from_attributes": True}


_MODELS = dict(
    out_model=PerformanceOut, config_out=PerfConfigOut,
    config_create=PerfConfigCreate, config_update=PerfConfigUpdate,
)


def _unknown_sector(code: str) -> dict:
    return error_detail("indicators.unknown_sector", "Unknown sector: {code}", code=code)


country_router = make_universe_router(UniverseRoutes(
    segment="country-performance", collection="countries", job="refresh_country_performance",
    not_found=unknown_country, **_MODELS,
    compute=country.compute_country_performance,
    list_configs=country.list_country_configs,
    create_config=country.create_country_config,
    update_config=country.update_country_config,
    delete_config=country.delete_country_config,
))

sector_router = make_universe_router(UniverseRoutes(
    segment="sector-performance", collection="sectors", job="refresh_sector_performance",
    not_found=_unknown_sector, **_MODELS,
    compute=sector.compute_sector_performance,
    list_configs=sector.list_sector_configs,
    create_config=sector.create_sector_config,
    update_config=sector.update_sector_config,
    delete_config=sector.delete_sector_config,
))

bond_router = make_universe_router(UniverseRoutes(
    segment="bond-performance", collection="countries", job="refresh_bond_performance",
    not_found=unknown_country, **_MODELS,
    compute=bond.compute_bond_performance,
    list_configs=bond.list_bond_configs,
    create_config=bond.create_bond_config,
    update_config=bond.update_bond_config,
    delete_config=bond.delete_bond_config,
))
