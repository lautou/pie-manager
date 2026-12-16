# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel

from app.core.database import get_db
from app.services.price_service import r2
from app.services.rebalancing_service import (
    PoolRebalanceInput,
    compute_injection_total_needed,
    compute_rebalancing,
    find_untargeted_pools_with_value,
    get_tolerance_ok_pct,
)
from app.services.dashboard_service import get_liquidity_eur
from app.services.valuation_service import load_pool_values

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
    pools, pool_values = await load_pool_values(db, body.portfolio_id)
    if not pools:
        raise HTTPException(status_code=404, detail="No active pools found for portfolio")
    liquidity_eur = await get_liquidity_eur(db, body.portfolio_id)

    pool_inputs = [
        PoolRebalanceInput(
            id=pool.id,
            name=pool.name,
            strategy=pool.strategy,
            target_pct=pool.target_pct,
            current_value=pool_values[pool.id],
        )
        for pool in pools
    ]

    tolerance_ok_pct = await get_tolerance_ok_pct(db)
    results = compute_rebalancing(
        pool_inputs, liquidity_eur, body.external_injection,
        commission_pct=body.commission_pct,
        commission_min=body.commission_min,
        tolerance_ok_pct=tolerance_ok_pct,
    )

    total_current = sum(p.current_value for p in pool_inputs)
    total_apport = liquidity_eur + body.external_injection
    injection_total_needed = compute_injection_total_needed(pool_inputs)
    blocking_pools = find_untargeted_pools_with_value(pool_inputs)

    return RebalancingOut(
        total_current=r2(total_current),
        total_apport=r2(total_apport),
        total_after=r2(total_current + total_apport),
        liquidity_available=r2(liquidity_eur),
        external_injection=r2(body.external_injection),
        injection_total_needed=injection_total_needed,
        injection_blocking_pools=[
            PoolBlockingOut(id=p.id, name=p.name, current_value=r2(p.current_value))
            for p in blocking_pools
        ],
        pools=[PoolRebalanceOut(**r.__dict__) for r in results],
    )
