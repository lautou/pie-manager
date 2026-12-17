# SPDX-License-Identifier: AGPL-3.0-or-later
"""Unit tests for the carry-forward CRUD functions of services/fiscal_service.py."""
import pytest

from app.models import Portfolio
from app.services import fiscal_service


async def _portfolio(db_session, name: str) -> Portfolio:
    portfolio = Portfolio(name=name)
    db_session.add(portfolio)
    await db_session.flush()
    return portfolio


@pytest.mark.asyncio
async def test_carry_forward_crud(db_session):
    p = await _portfolio(db_session, "CF-Svc-CRUD")
    old = fiscal_service.create_carry_forward(db_session, p.id, 2022, 100.0)
    new = fiscal_service.create_carry_forward(db_session, p.id, 2024, 50.0)
    await db_session.flush()

    listed = await fiscal_service.list_carry_forwards(db_session, p.id)
    assert [e.tax_year for e in listed] == [2024, 2022]
    assert await fiscal_service.get_carry_forward(db_session, old.id) is old

    fiscal_service.update_carry_forward(new, 75.5)
    assert new.amount_eur == 75.5

    await fiscal_service.delete_carry_forward(db_session, old)
    await db_session.flush()
    assert await fiscal_service.get_carry_forward(db_session, old.id) is None
    assert [e.id for e in await fiscal_service.list_carry_forwards(db_session, p.id)] == [new.id]


@pytest.mark.asyncio
async def test_create_carry_forward_does_not_flush(db_session):
    """The unique-constraint violation must surface at the router's commit, not here."""
    p = await _portfolio(db_session, "CF-Svc-NoFlush")
    entry = fiscal_service.create_carry_forward(db_session, p.id, 2023, 10.0)
    assert entry.id is None
    assert entry in db_session.new
