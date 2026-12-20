# SPDX-License-Identifier: AGPL-3.0-or-later
"""Equity risk premium: the implied Fed Model/Damodaran premium bar chart of the "Premium
action" tab of the Indicateurs page, mounted at /api/indicators like indicators.py. Built by
`make_universe_router` like the performance universes; only its models differ."""
from __future__ import annotations

from datetime import date

from pydantic import BaseModel

from app.api.universe_routes import UniverseRoutes, make_universe_router, unknown_country
from app.services import equity_premium_service as premium


class EquityPremiumOut(BaseModel):
    code: str
    label: str
    premium_pct: float
    equity_yield_pct: float
    bond_yield_pct: float
    equity_label: str
    bond_label: str
    asof_date: date


class EquityPremiumConfigUpdate(BaseModel):
    label: str
    equity_ticker: str
    bond_ticker: str
    equity_label: str
    bond_label: str


class EquityPremiumConfigCreate(EquityPremiumConfigUpdate):
    code: str


class EquityPremiumConfigOut(EquityPremiumConfigCreate):
    model_config = {"from_attributes": True}


router = make_universe_router(UniverseRoutes(
    segment="equity-premium", collection="countries", job="refresh_equity_premium",
    not_found=unknown_country,
    out_model=EquityPremiumOut, config_out=EquityPremiumConfigOut,
    config_create=EquityPremiumConfigCreate, config_update=EquityPremiumConfigUpdate,
    compute=premium.compute_equity_premiums,
    list_configs=premium.list_premium_configs,
    create_config=premium.create_premium_config,
    update_config=premium.update_premium_config,
    delete_config=premium.delete_premium_config,
))
