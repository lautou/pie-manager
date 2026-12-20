# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Bulk transaction import — download a filled-in Excel template, validate it (dry-run, no DB
writes), then commit the rows the user selects. See CLAUDE.md's "Bulk transaction import
(Excel)" section for the full Sens table and the conventions this endpoint set encodes.
"""
from __future__ import annotations

import json
from io import BytesIO
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pgqueuer import Queries
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError, api_error
from app.core.pgq import get_pgq_queries
from app.services.transaction_service import trigger_snapshot_recompute
from app.core.database import get_db
from app.services.import_rows import RowResult
from app.services.import_service import commit_import, load_reference_data, validate_import
from app.services.import_workbook import build_template_workbook, parse_uploaded_workbook

router = APIRouter(tags=["transaction-import"])


class ResolvedFeeOut(BaseModel):
    ticker: str
    amount: float
    currency: str


class ResolvedOut(BaseModel):
    portfolio_id: int
    account_id: int
    portfolio_name: str
    account_name: str
    date: str
    type: str
    operation: Optional[str]
    ticker: str
    currency: str
    exchange_rate: float
    quantity: float
    unit_price: float
    fees: list[ResolvedFeeOut] = []
    linked_to_row: Optional[int] = None


class DuplicateOut(BaseModel):
    kind: str
    transaction_id: Optional[int] = None
    row_number: Optional[int] = None


class RowMessageOut(BaseModel):
    """One row error or warning, coded like an API error (app.core.errors.error_detail): the
    frontend translates it under apiErrors.<code>, `message` is the English fallback."""
    code: str
    message: str
    params: dict[str, Any] = {}


class RowResultOut(BaseModel):
    row_number: int
    status: str
    sens: Optional[str]
    resolved: Optional[ResolvedOut] = None
    errors: list[RowMessageOut]
    warnings: list[RowMessageOut]
    duplicate_of: Optional[DuplicateOut] = None


class SummaryOut(BaseModel):
    total_rows: int
    ok: int
    errors: int
    duplicates: int


class ValidateResponse(BaseModel):
    rows: list[RowResultOut]
    summary: SummaryOut


class CommitResponse(BaseModel):
    status: str
    imported_count: int
    created_transaction_ids: list[int]


def _row_result_to_out(r: RowResult) -> RowResultOut:
    resolved_out = None
    if r.resolved is not None:
        resolved_out = ResolvedOut(
            portfolio_id=r.resolved.portfolio_id,
            account_id=r.resolved.account_id,
            portfolio_name=r.resolved.portfolio_name,
            account_name=r.resolved.account_name,
            date=r.resolved.date.isoformat(),
            type=r.resolved.type,
            operation=r.resolved.operation,
            ticker=r.resolved.ticker,
            currency=r.resolved.currency,
            exchange_rate=r.resolved.exchange_rate,
            quantity=r.resolved.quantity,
            unit_price=r.resolved.unit_price,
            fees=[ResolvedFeeOut(ticker=f.ticker, amount=f.amount, currency=f.currency) for f in r.resolved.fees],
            linked_to_row=r.resolved.linked_to_row,
        )
    duplicate_out = None
    if r.duplicate_of is not None:
        duplicate_out = DuplicateOut(
            kind=r.duplicate_of.kind,
            transaction_id=r.duplicate_of.transaction_id,
            row_number=r.duplicate_of.row_number,
        )
    return RowResultOut(
        row_number=r.row_number, status=r.status, sens=r.sens,
        resolved=resolved_out, errors=r.errors, warnings=r.warnings,
        duplicate_of=duplicate_out,
    )


@router.get("/template/{filename}")
async def download_import_template(filename: str, db: AsyncSession = Depends(get_db)):
    # `filename` is unused (always the same constant) — its only purpose is to make the
    # download URL itself end in a real filename. Some WebKit-based browsers (e.g. Epiphany,
    # this app's fallback native-window mode on Linux) ignore Content-Disposition when
    # naming a download triggered via a synthetic <a download> click and instead generate a
    # random UUID name; putting the filename in the URL path is the standard, portable
    # workaround since virtually every browser/webview falls back to the URL's last path
    # segment when it can't otherwise determine a name.
    ref = await load_reference_data(db)
    wb = build_template_workbook(ref)
    buffer = BytesIO()
    wb.save(buffer)
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="modele_import_transactions.xlsx"'},
    )


async def _read_and_parse_upload(file: UploadFile) -> list[dict]:
    """Shared by /validate and /commit: reads the upload and parses it. Any parse failure
    (bad file type, missing sheet) is a coded 400 (an ApiError)."""
    file_bytes = await file.read()
    return parse_uploaded_workbook(file_bytes)


@router.post("/validate", response_model=ValidateResponse)
async def validate_import_file(file: UploadFile = File(...), db: AsyncSession = Depends(get_db)):
    raw_rows = await _read_and_parse_upload(file)
    result = await validate_import(db, raw_rows)
    return ValidateResponse(
        rows=[_row_result_to_out(r) for r in result.rows],
        summary=SummaryOut(**result.summary.__dict__),
    )


@router.post("/commit", response_model=CommitResponse)
async def commit_import_file(
    file: UploadFile = File(...),
    include_rows: str = Form(...),
    db: AsyncSession = Depends(get_db),
    queries: Queries = Depends(get_pgq_queries),
):
    try:
        include_row_numbers = set(json.loads(include_rows))
    except (json.JSONDecodeError, TypeError):
        raise api_error(400, "import.invalid_include_rows", "include_rows must be a JSON list of row numbers.")

    raw_rows = await _read_and_parse_upload(file)
    try:
        result = await commit_import(db, raw_rows, include_row_numbers)
    except (HTTPException, ApiError):
        await db.rollback()
        raise
    except Exception as exc:
        await db.rollback()
        raise api_error(500, "import.failed", "Import failed: {error}", error=str(exc))

    if result.created_ids:
        await db.commit()
        # Recomputes every portfolio from that date, whichever portfolio is passed.
        await trigger_snapshot_recompute(result.portfolio_id, result.first_date, queries)

    return CommitResponse(status="ok", imported_count=len(result.created_ids), created_transaction_ids=result.created_ids)
