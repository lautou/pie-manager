# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel

from app.core.database import get_db
from app.services.tri_service import compute_tri

router = APIRouter(tags=["dashboard"])


class TRIOut(BaseModel):
    tri_pct: float
    tri_label: str
    total_investi: float
    total_retire: float
    valeur_actuelle: float
    nb_flux: int


@router.get("/tri", response_model=TRIOut)
async def get_tri(
    portfolio_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """IRR (XIRR) of the whole portfolio, see tri_service."""
    return TRIOut(**await compute_tri(db, portfolio_id))
