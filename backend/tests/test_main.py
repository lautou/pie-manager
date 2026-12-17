# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Tests for app/main.py — covers the lifespan startup/shutdown event.

The lifespan function has several independent try/except blocks, all PgQueuer-based (issue #66
step 4: fill_missing_snapshots moved off Celery's .delay() to the same enqueue pattern as
refresh_prices_live/refresh_etf_holdings/refresh_macro_indicators/
refresh_country_performance/refresh_sector_performance/refresh_equity_premium), each
`await get_pgq_queries().enqueue(name, payload=b"startup")`. Each is swallowed on exception to
never block startup, independently of the others (one failing must not prevent the others from
running).

`init_pgq_pool`/`close_pgq_pool`/`get_pgq_queries` are mocked by the autouse fixture below —
without this, lifespan would try to open a real asyncpg pool against the (absent, in tests)
Postgres.
"""
import pytest
from unittest.mock import AsyncMock, patch

from app.main import app, lifespan


# Every startup job, in the order lifespan enqueues them (spelled out, not read from
# app.main.STARTUP_JOBS, so a job dropped from there fails these tests).
STARTUP_JOBS = [
    "fill_missing_snapshots",
    "refresh_prices_live",
    "refresh_etf_holdings",
    "refresh_macro_indicators",
    "refresh_country_performance",
    "refresh_sector_performance",
    "refresh_equity_premium",
    "refresh_bond_performance",
]


class _FakeQueries:
    """Stand-in for pgqueuer.Queries: records every enqueue() call as (entrypoint, payload),
    and raises for the entrypoints listed in `failing`."""

    def __init__(self):
        self.calls: list[tuple[str, bytes | None]] = []
        self.failing: set[str] = set()

    async def enqueue(self, entrypoint, payload=None, priority=0):
        self.calls.append((entrypoint, payload))
        if entrypoint in self.failing:
            raise ConnectionError("job queue unavailable")
        return [1]


@pytest.fixture
def fake_queries():
    return _FakeQueries()


@pytest.fixture(autouse=True)
def _patch_startup_tasks(fake_queries):
    """Patch PgQueuer's pool init/close + get_pgq_queries with a fake Queries, for every test
    in this file — so `async with lifespan(app)` never opens a real asyncpg connection."""
    with patch("app.core.pgq.init_pgq_pool", new_callable=AsyncMock), \
         patch("app.core.pgq.close_pgq_pool", new_callable=AsyncMock), \
         patch("app.core.pgq.get_pgq_queries", return_value=fake_queries):
        yield


@pytest.mark.asyncio
async def test_lifespan_enqueues_every_startup_job_once_with_a_startup_payload(fake_queries):
    async with lifespan(app):
        pass

    assert fake_queries.calls == [(job, b"startup") for job in STARTUP_JOBS]


@pytest.mark.asyncio
@pytest.mark.parametrize("failing_job", STARTUP_JOBS)
async def test_lifespan_a_failing_startup_job_blocks_neither_startup_nor_the_others(
    fake_queries, failing_job,
):
    """An exception enqueuing one job is swallowed: startup completes, and every other job
    is still enqueued once (the try/except blocks are independent)."""
    fake_queries.failing.add(failing_job)
    entered = False
    async with lifespan(app):
        entered = True

    assert entered
    assert fake_queries.calls == [(job, b"startup") for job in STARTUP_JOBS]


@pytest.mark.asyncio
async def test_lifespan_calls_init_and_close_pgq_pool():
    """init_pgq_pool() runs once at startup, close_pgq_pool() once at shutdown."""
    with patch("app.core.pgq.init_pgq_pool", new_callable=AsyncMock) as mock_init, \
         patch("app.core.pgq.close_pgq_pool", new_callable=AsyncMock) as mock_close, \
         patch("app.core.pgq.get_pgq_queries", return_value=_FakeQueries()):
        async with lifespan(app):
            mock_init.assert_awaited_once()
            mock_close.assert_not_awaited()
        mock_close.assert_awaited_once()
