# SPDX-License-Identifier: AGPL-3.0-or-later
"""`make_universe_router`: the whole HTTP surface of a code-keyed universe (country, sector and
bond performance, equity premium), built from one `UniverseRoutes` spec, so those routers
differ only by their models, URL segments and service functions.

No `from __future__ import annotations` here: the endpoints are annotated with the spec's own
models, which FastAPI must resolve from the closure, not from module globals."""
from dataclasses import asdict, dataclass
from typing import Any, Awaitable, Callable, Optional

from fastapi import APIRouter, Depends
from pgqueuer import Queries
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.code_keyed_routes import commit_crud
from app.api.routers.indicators import MacroSyncStatusOut
from app.core.database import get_db
from app.core.errors import error_detail
from app.core.pgq import get_pgq_queries
from app.tasks import job_runs


def unknown_country(code: str) -> dict:
    """The 404 detail of the country-keyed universes (country and bond performance, equity
    premium)."""
    return error_detail("indicators.unknown_country", "Unknown country: {code}", code=code)


@dataclass(frozen=True)
class UniverseRoutes:
    """One code-keyed universe's HTTP surface, mounted under /api/indicators:
    `GET /{segment}` (the computed chart), CRUD on `/{segment}/{collection}[/{code}]`,
    `POST /{segment}/refresh` (enqueues `job`) and `GET /{segment}/sync-status`.

    `config_update` lists the editable fields; `config_create` adds `code` to them. The
    service functions take them as keyword arguments. `out_model` validates each computed
    result (a dataclass). `not_found` builds the coded detail of the 404 on an unknown
    `{code}` (a literal `error_detail` call, so the locale guard test sees its code)."""
    segment: str
    collection: str
    job: str
    not_found: Callable[[str], dict]
    out_model: type[BaseModel]
    config_out: type[BaseModel]
    config_create: type[BaseModel]
    config_update: type[BaseModel]
    compute: Callable[[AsyncSession], Awaitable[list[Any]]]
    list_configs: Callable[[AsyncSession], Awaitable[list[Any]]]
    create_config: Callable[..., Awaitable[Any]]
    update_config: Callable[..., Awaitable[Optional[Any]]]
    delete_config: Callable[[AsyncSession, str], Awaitable[Optional[bool]]]


def make_universe_router(spec: UniverseRoutes) -> APIRouter:
    router = APIRouter(tags=[spec.segment])
    base = f"/{spec.segment}"
    items = f"{base}/{spec.collection}"
    out_model, config_out = spec.out_model, spec.config_out
    config_create, config_update = spec.config_create, spec.config_update

    @router.get(base, response_model=list[out_model])
    async def get_results(db: AsyncSession = Depends(get_db)):
        return [out_model.model_validate(asdict(r)) for r in await spec.compute(db)]

    @router.get(items, response_model=list[config_out])
    async def list_items(db: AsyncSession = Depends(get_db)):
        return await spec.list_configs(db)

    @router.post(items, response_model=config_out, status_code=201)
    async def create_item(body: config_create, db: AsyncSession = Depends(get_db)):
        return await commit_crud(db, spec.create_config(db, **body.model_dump()))

    @router.put(f"{items}/{{code}}", response_model=config_out)
    async def update_item(code: str, body: config_update, db: AsyncSession = Depends(get_db)):
        return await commit_crud(db, spec.update_config(db, code, **body.model_dump()), spec.not_found(code))

    @router.delete(f"{items}/{{code}}", status_code=204)
    async def delete_item(code: str, db: AsyncSession = Depends(get_db)):
        await commit_crud(db, spec.delete_config(db, code), spec.not_found(code))

    @router.post(f"{base}/refresh", response_model=dict)
    async def refresh(queries: Queries = Depends(get_pgq_queries)):
        """Enqueues an on-demand refresh via PgQueuer (admin use)."""
        job_ids = await queries.enqueue(spec.job, payload=b"on_demand")
        return {"job_id": job_ids[0], "status": "queued"}

    @router.get(f"{base}/sync-status", response_model=MacroSyncStatusOut)
    async def sync_status(db: AsyncSession = Depends(get_db)):
        """The last refresh's status from job_runs (populated by PgQueuer)."""
        return await job_runs.latest_sync_status(db, spec.job)

    return router
