# SPDX-License-Identifier: AGPL-3.0-or-later
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routers import portfolios, products, brokers, transactions, pools, prices, snapshots, dashboard, admin
from app.api.routers import holdings, rebalancing, analytics, pv, fiscal, indicators, transaction_import
from app.api.routers import country_performance
from app.api.routers import sector_performance
from app.api.routers import equity_premium
from app.api.routers import bond_performance
from app.core.config import settings
from app.core.errors import ApiError, api_error_handler
from app.frontend import mount_frontend


# PgQueuer entrypoints enqueued once at startup, in this order, so the UI doesn't wait for
# each one's next scheduled run.
STARTUP_JOBS = (
    "fill_missing_snapshots",       # fill any missing daily snapshots
    "refresh_prices_live",          # next scheduled run: up to 15 min away
    "refresh_etf_holdings",         # up to a week away
    "refresh_macro_indicators",     # up to a day away
    "refresh_country_performance",  # up to a day away
    "refresh_sector_performance",   # up to a day away
    "refresh_equity_premium",       # up to a day away
    "refresh_bond_performance",     # up to a day away
)


async def _enqueue_startup_job(get_pgq_queries, entrypoint: str) -> None:
    """Enqueues one non-blocking startup job; a failure never blocks startup nor the others."""
    try:
        await get_pgq_queries().enqueue(entrypoint, payload=b"startup")
    except Exception:
        pass  # Don't block startup if the job queue is unavailable


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.core.pgq import close_pgq_pool, get_pgq_queries, init_pgq_pool
    await init_pgq_pool()  # never raises — see app/core/pgq.py

    for entrypoint in STARTUP_JOBS:
        await _enqueue_startup_job(get_pgq_queries, entrypoint)

    yield
    await close_pgq_pool()


app = FastAPI(
    title="PIE Manager API",
    version="1.0.0",
    lifespan=lifespan,
    redirect_slashes=False,   # prevent 307 redirects on missing trailing slashes
)
app.add_exception_handler(ApiError, api_error_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(portfolios.router, prefix="/api/portfolios")
app.include_router(products.router, prefix="/api/products")
app.include_router(brokers.router, prefix="/api/brokers")
app.include_router(transactions.router, prefix="/api/transactions")
app.include_router(pools.router, prefix="/api/pools")
app.include_router(prices.router, prefix="/api/prices")
app.include_router(snapshots.router, prefix="/api/snapshots")
app.include_router(dashboard.router, prefix="/api/dashboard")
app.include_router(holdings.router, prefix="/api/dashboard")
app.include_router(rebalancing.router, prefix="/api/dashboard")
app.include_router(analytics.router, prefix="/api/dashboard")
app.include_router(admin.router, prefix="/api/admin")
app.include_router(pv.router, prefix="/api/pv")
app.include_router(fiscal.router, prefix="/api/fiscal")
app.include_router(indicators.router, prefix="/api/indicators")
app.include_router(country_performance.router, prefix="/api/indicators")
app.include_router(sector_performance.router, prefix="/api/indicators")
app.include_router(equity_premium.router, prefix="/api/indicators")
app.include_router(bond_performance.router, prefix="/api/indicators")
app.include_router(transaction_import.router, prefix="/api/transactions/import")


@app.get("/health")
async def health():
    return {"status": "ok"}


# Must be the last thing registered in this file - see mount_frontend's own docstring for why.
mount_frontend(app, settings.frontend_dist_dir)
