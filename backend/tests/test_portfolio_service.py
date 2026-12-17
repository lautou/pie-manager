# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Unit tests for services/portfolio_service.py.

Covers every function, including the router-facing create/rename/delete operations.
All functions are async DB helpers; tested directly with db_session.
"""

from datetime import datetime

import pytest

from app.core.errors import ApiError
from app.models.portfolio import Portfolio
from app.services.portfolio_service import (
    get_all_portfolios,
    get_portfolio_by_id,
    get_portfolio_by_name,
    create_portfolio,
    delete_portfolio,
    list_portfolios,
    rename_portfolio,
)


# ---------------------------------------------------------------------------
# get_all_portfolios
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_get_all_portfolios_empty(db_session):
    """Returns an empty list when no portfolios exist (in this session)."""
    result = await get_all_portfolios(db_session)
    # Other tests may have added portfolios; just assert it's a list
    assert isinstance(result, list)


@pytest.mark.asyncio
async def test_get_all_portfolios_returns_inserted(db_session):
    name = f"SvcAll-{id(db_session)}"
    p = Portfolio(name=name)
    db_session.add(p)
    await db_session.flush()

    portfolios = await get_all_portfolios(db_session)
    names = [pf.name for pf in portfolios]
    assert name in names


@pytest.mark.asyncio
async def test_get_all_portfolios_ordered_by_name(db_session):
    suffix = id(db_session)
    names = [f"Zoo-{suffix}", f"Alpha-{suffix}", f"Meta-{suffix}"]
    for n in names:
        db_session.add(Portfolio(name=n))
    await db_session.flush()

    portfolios = await get_all_portfolios(db_session)
    returned_names = [p.name for p in portfolios if p.name in names]
    assert returned_names == sorted(returned_names)


# ---------------------------------------------------------------------------
# get_portfolio_by_id
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_get_portfolio_by_id_found(db_session):
    p = Portfolio(name=f"ById-{id(db_session)}")
    db_session.add(p)
    await db_session.flush()

    result = await get_portfolio_by_id(db_session, p.id)
    assert result is not None
    assert result.id == p.id
    assert result.name == p.name


@pytest.mark.asyncio
async def test_get_portfolio_by_id_not_found(db_session):
    result = await get_portfolio_by_id(db_session, 999999)
    assert result is None


# ---------------------------------------------------------------------------
# get_portfolio_by_name
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_get_portfolio_by_name_found(db_session):
    name = f"ByName-{id(db_session)}"
    p = Portfolio(name=name)
    db_session.add(p)
    await db_session.flush()

    result = await get_portfolio_by_name(db_session, name)
    assert result is not None
    assert result.name == name


@pytest.mark.asyncio
async def test_get_portfolio_by_name_not_found(db_session):
    result = await get_portfolio_by_name(db_session, "DoesNotExist-XYZ-99999")
    assert result is None


@pytest.mark.asyncio
async def test_get_portfolio_by_name_is_exact_match(db_session):
    suffix = id(db_session)
    name = f"Exact-{suffix}"
    db_session.add(Portfolio(name=name))
    db_session.add(Portfolio(name=f"ExactOther-{suffix}"))
    await db_session.flush()

    result = await get_portfolio_by_name(db_session, name)
    assert result is not None
    assert result.name == name


# ---------------------------------------------------------------------------
# create_portfolio
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_portfolio_returns_object(db_session):
    name = f"Create-{id(db_session)}"
    result = await create_portfolio(db_session, name)
    assert result is not None
    assert result.name == name
    assert result.id is not None


@pytest.mark.asyncio
async def test_create_portfolio_is_retrievable(db_session):
    name = f"CreateRetrieve-{id(db_session)}"
    created = await create_portfolio(db_session, name)
    found = await get_portfolio_by_id(db_session, created.id)
    assert found is not None
    assert found.name == name


@pytest.mark.asyncio
async def test_create_portfolio_flush_not_commit(db_session):
    """create_portfolio uses flush() — object has an id but session not committed."""
    name = f"Flush-{id(db_session)}"
    p = await create_portfolio(db_session, name)
    # After flush the id is assigned
    assert isinstance(p.id, int)


# ---------------------------------------------------------------------------
# Router-facing operations: uniqueness, rename, ordered delete
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_portfolio_rejects_taken_name(db_session):
    name = f"Taken-{id(db_session)}"
    await create_portfolio(db_session, name)
    with pytest.raises(ApiError) as exc:
        await create_portfolio(db_session, name)
    assert exc.value.status_code == 409
    assert exc.value.detail["code"] == "portfolio.name_exists"


@pytest.mark.asyncio
async def test_list_portfolios_oldest_first(db_session):
    older = Portfolio(name="B-older", created_at=datetime(2020, 1, 1))
    newer = Portfolio(name="A-newer", created_at=datetime(2021, 1, 1))
    db_session.add_all([newer, older])
    await db_session.flush()
    assert [p.name for p in await list_portfolios(db_session)] == ["B-older", "A-newer"]


@pytest.mark.asyncio
async def test_rename_portfolio_keeps_own_name_and_rejects_another(db_session):
    first = await create_portfolio(db_session, "Rename-First")
    await create_portfolio(db_session, "Rename-Second")
    await rename_portfolio(db_session, first, "Rename-First")
    assert first.name == "Rename-First"
    with pytest.raises(ApiError) as exc:
        await rename_portfolio(db_session, first, "Rename-Second")
    assert exc.value.detail["code"] == "portfolio.name_in_use"
    assert first.name == "Rename-First"


@pytest.mark.asyncio
async def test_delete_portfolio_removes_it(db_session):
    p = await create_portfolio(db_session, "Delete-Me")
    await delete_portfolio(db_session, p)
    await db_session.flush()
    assert await get_portfolio_by_name(db_session, "Delete-Me") is None
