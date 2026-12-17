# SPDX-License-Identifier: AGPL-3.0-or-later
"""Products (financial instruments and fee products): CRUD.

`app/api/routers/products.py` keeps fetch-or-404, the transaction boundary (commit/refresh)
and the response schema; the queries and writes live here, with the request schemas they
consume."""
from __future__ import annotations

from typing import Optional

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models import Product
from app.models.transaction import Transaction


class ProductCreate(BaseModel):
    ticker: str
    name: str
    category: Optional[str] = None
    instrument_type: Optional[str] = None
    fee_type: Optional[str] = None
    currency: Optional[str] = None
    isin: Optional[str] = None
    notes: Optional[str] = None


class ProductUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    instrument_type: Optional[str] = None
    fee_type: Optional[str] = None
    currency: Optional[str] = None
    isin: Optional[str] = None
    notes: Optional[str] = None
    is_ttf_eligible: Optional[bool] = None


async def list_products(db: AsyncSession, category: Optional[str] = None) -> list[Product]:
    """Every product, or only those of `category` when one is given."""
    stmt = select(Product)
    if category:
        stmt = stmt.where(Product.category == category)
    return list((await db.execute(stmt)).scalars().all())


async def get_product(db: AsyncSession, ticker: str) -> Optional[Product]:
    return (await db.execute(select(Product).where(Product.ticker == ticker))).scalar_one_or_none()


def create_product(db: AsyncSession, body: ProductCreate) -> Product:
    """Adds the product to the session; the caller commits."""
    product = Product(**body.model_dump())
    db.add(product)
    return product


def update_product(product: Product, body: ProductUpdate) -> None:
    """Applies the fields sent, leaving the others unchanged."""
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(product, field, value)


async def delete_product(db: AsyncSession, product: Product) -> None:
    """Deletes the product, refused (400) while transactions still use its ticker."""
    count = (await db.execute(
        select(func.count()).select_from(Transaction).where(Transaction.ticker == product.ticker)
    )).scalar_one()
    if count > 0:
        raise ApiError(
            400, "product.in_use",
            "This product is used in {count} transaction(s) and cannot be deleted.", count=count,
        )
    await db.delete(product)
