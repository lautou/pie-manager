# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel

from app.core.errors import api_error
from app.core.database import get_db
from app.services.rebalancing_service import simulate_rebalancing

router = APIRouter(tags=["dashboard"])


class RebalancingRequest(BaseModel):
    portfolio_id: int
    external_injection: float = 0.0
    commission_pct: float = 0.0   # percentage, e.g. 0.1 means 0.1%
    commission_min: float = 0.0   # minimum € per trade, e.g. 1.0


class PoolBlockingOut(BaseModel):
    id: int
    name: str
    current_value: float


class PoolRebalanceOut(BaseModel):
    id: int
    name: str
    strategy: str
    target_pct: float
    current_value: float
    current_pct: float
    target_value_after: float
    injection_amount: float
    rebalance_amount: float
    hybrid_amount: float
    injection_fee: float = 0.0
    rebalance_fee: float = 0.0
    hybrid_fee: float = 0.0
    injection_net: float = 0.0
    rebalance_net: float = 0.0
    hybrid_net: float = 0.0


class RebalancingOut(BaseModel):
    total_current: float
    total_apport: float
    total_after: float
    liquidity_available: float
    external_injection: float
    injection_total_needed: float | None
    injection_blocking_pools: list[PoolBlockingOut]
    pools: list[PoolRebalanceOut]


@router.post("/rebalancing", response_model=RebalancingOut)
async def compute_rebalancing_endpoint(
    body: RebalancingRequest,
    db: AsyncSession = Depends(get_db),
):
    result = await simulate_rebalancing(
        db, body.portfolio_id, body.external_injection,
        commission_pct=body.commission_pct, commission_min=body.commission_min,
    )
    if result is None:
        raise api_error(404, "rebalancing.no_pools", "No active pools found for portfolio")
    return result
