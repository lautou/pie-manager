# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Shared FastAPI router helper — the "fetch by column or 404" shape hand-copied across
brokers.py/pools.py/products.py/portfolios.py/fiscal.py before being collapsed here.
(The "block delete while referenced" check that used to live here moved into
broker_service.delete_broker/product_service.delete_product, its only callers.)
"""
from __future__ import annotations

from typing import Any

from fastapi import HTTPException

from app.core.errors import error_detail
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute


async def get_or_404(
    db: AsyncSession, column: InstrumentedAttribute, value: Any,
    code: str, message: str,
) -> Any:
    """Fetch the single row where `column == value`, or raise a 404.

    `column` is any mapped column (e.g. `Broker.id`, `Product.ticker`) — its owning model is
    resolved from the column itself, so one helper covers every primary-key shape in this app.
    `code`/`message` form the 404's coded detail (see app/core/errors.py).
    """
    result = await db.execute(select(column.class_).where(column == value))
    instance = result.scalar_one_or_none()
    if instance is None:
        raise HTTPException(status_code=404, detail=error_detail(code, message))
    return instance

