# SPDX-License-Identifier: AGPL-3.0-or-later
from __future__ import annotations
from fastapi import APIRouter, Depends, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, ConfigDict
from typing import Optional

from app.core.database import get_db
from app.models import Product
from app.services import product_service
from app.services.product_service import ProductCreate, ProductUpdate
from app.core.errors import api_error

router = APIRouter(tags=["products"])


async def _get_product_or_404(db: AsyncSession, ticker: str) -> Product:
    product = await product_service.get_product(db, ticker)
    if product is None:
        raise api_error(404, "product.not_found", "Product not found")
    return product


class ProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    ticker: str
    name: str
    category: Optional[str]
    instrument_type: Optional[str] = None
    fee_type: Optional[str] = None
    currency: Optional[str]
    isin: Optional[str]
    notes: Optional[str]
    is_ttf_eligible: bool = False


@router.get("/", response_model=list[ProductOut])
async def list_products(
    category: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
):
    return await product_service.list_products(db, category)


@router.post("/", response_model=ProductOut, status_code=201)
async def create_product(body: ProductCreate, db: AsyncSession = Depends(get_db)):
    product = product_service.create_product(db, body)
    try:
        await db.commit()
    except IntegrityError:
        # The ticker is the primary key: a second product with it fails at commit.
        await db.rollback()
        raise api_error(409, "product.ticker_exists", "A product with ticker {ticker} already exists", ticker=body.ticker)
    await db.refresh(product)
    return product


@router.put("/{ticker}", response_model=ProductOut)
async def update_product(
    ticker: str, body: ProductUpdate, db: AsyncSession = Depends(get_db)
):
    product = await _get_product_or_404(db, ticker)
    product_service.update_product(product, body)
    await db.commit()
    await db.refresh(product)
    return product


@router.delete("/{ticker}", status_code=204)
async def delete_product(ticker: str, db: AsyncSession = Depends(get_db)):
    product = await _get_product_or_404(db, ticker)
    await product_service.delete_product(db, product)
    await db.commit()
