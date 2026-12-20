# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Bulk transaction import from an uploaded Excel file: the two DB-touching operations the
transaction_import router calls, split into cohesive modules:
  - app.services.import_rules: the "Sens" rules (SENS_RULES).
  - app.services.import_rows: `resolve_row`, the pure function (no DB access) that maps one raw
    spreadsheet row to a fully-resolved, signed set of Transaction fields or a list of
    validation errors, and the result types.
  - app.services.import_workbook: the .xlsx <-> row-dict conversion for both directions
    (`parse_uploaded_workbook`, `build_template_workbook`).
  - this module: `validate_import` loads the reference data (portfolios/brokers/products) once
    per call, resolves every row against it, attaches the "Frais lié" rows to their transaction,
    then runs duplicate detection (in-file and in-DB). It never writes to the database.
    `commit_import` re-validates and creates the selected rows through
    `app.services.transaction_service.create_transaction_core`, all or nothing, without
    committing: the router commits and triggers the snapshot recompute.

See .claude/rules/transaction-import.md for the full Sens table and the non-obvious
conventions it encodes (Or physique quantity=±1, forex-ticker Devise special case).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date as Date
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError, error_detail
from app.models import Broker, Portfolio, PortfolioAccount, Product, Transaction
from app.services.import_rows import (
    DuplicateRef, ImportSummary, ReferenceData, ResolvedFee, ResolvedTransaction, RowResult,
    ValidateResult, clean_str, resolve_row,
)
from app.services.import_rules import FEE_PARENT_SENS, FLOAT_TOL, LINKED_FEE_SENS


async def load_reference_data(db: AsyncSession) -> ReferenceData:
    portfolios = (await db.execute(select(Portfolio))).scalars().all()
    brokers = (await db.execute(select(Broker))).scalars().all()
    portfolio_accounts = (await db.execute(select(PortfolioAccount))).scalars().all()
    products = (await db.execute(select(Product))).scalars().all()

    brokers_by_name: dict[str, list[Broker]] = {}
    for b in brokers:
        brokers_by_name.setdefault(b.name, []).append(b)

    return ReferenceData(
        portfolios_by_name={p.name: p for p in portfolios},
        brokers_by_name=brokers_by_name,
        portfolio_account_pairs={(pa.portfolio_id, pa.broker_id) for pa in portfolio_accounts},
        products_by_ticker={p.ticker: p for p in products},
    )


def _dedup_key(r: ResolvedTransaction) -> tuple:
    return (
        r.portfolio_id, r.account_id, r.date, r.ticker, r.operation,
        round(r.quantity, 6), round(r.unit_price, 6), r.currency,
    )


def _keys_match(a: tuple, b: tuple) -> bool:
    if a[:5] != b[:5] or a[7] != b[7]:
        return False
    return abs(a[5] - b[5]) < FLOAT_TOL and abs(a[6] - b[6]) < FLOAT_TOL


async def _find_db_duplicate(db: AsyncSession, key: tuple) -> Optional[int]:
    portfolio_id, account_id, tx_date, ticker, operation, quantity, unit_price, currency = key
    stmt = select(Transaction).where(
        Transaction.portfolio_id == portfolio_id,
        Transaction.account_id == account_id,
        Transaction.date == tx_date,
        Transaction.ticker == ticker,
        Transaction.currency == currency,
    )
    if operation is None:
        stmt = stmt.where(Transaction.operation.is_(None))
    else:
        stmt = stmt.where(Transaction.operation == operation)
    candidates = (await db.execute(stmt)).scalars().all()
    for tx in candidates:
        if abs(tx.quantity - quantity) < FLOAT_TOL and abs(tx.unit_price - unit_price) < FLOAT_TOL:
            return tx.id
    return None


def _inherit_from_parent(raw_rows: list[dict]) -> list[dict]:
    """A "Frais lié" row may leave Portefeuille, Compte and Date blank: they come from the
    transaction row it follows. So may Taux de change when the fee is in that transaction's
    own currency (the fee is always converted at the transaction's rate). Returns copies,
    the uploaded rows are left untouched."""
    out, parent = [], None
    for raw in raw_rows:
        raw = dict(raw)
        if clean_str(raw.get("Sens")) != LINKED_FEE_SENS:
            parent = raw
        elif parent is not None:
            for col in ("Portefeuille", "Compte", "Date"):
                if raw.get(col) in (None, ""):
                    raw[col] = parent.get(col)
            if raw.get("Taux de change") in (None, "") and clean_str(raw.get("Devise")) == clean_str(parent.get("Devise")):
                raw["Taux de change"] = parent.get("Taux de change")
        out.append(raw)
    return out


def _attach_linked_fees(results: list[RowResult]) -> None:
    """Attaches every resolved "Frais lié" row to the transaction row right above it (the
    closest preceding non-"Frais lié" row), as one of its linked fee lines. A fee row that
    cannot be attached is an error, and so is its transaction: importing the transaction
    without one of its fees would silently drop that fee."""
    def fail(row: RowResult, error: dict) -> None:
        if row.status != "error":
            row.status, row.resolved, row.duplicate_of = "error", None, None
        row.errors.append(error)

    parent: Optional[RowResult] = None
    for r in results:
        if r.sens != LINKED_FEE_SENS:
            parent = r
            continue
        if parent is None or parent.sens not in FEE_PARENT_SENS:
            fail(r, error_detail(
                "import.linked_fee_orphan",
                "A 'Frais lié' row must directly follow a transaction that takes fees ({allowed}).",
                allowed=", ".join(sorted(FEE_PARENT_SENS)),
            ))
            continue
        errors = []
        if parent.status == "error":
            errors.append(error_detail(
                "import.linked_fee_parent_error", "The transaction on row {row} has errors.", row=parent.row_number,
            ))
        elif r.status != "error":
            fee, tx = r.resolved, parent.resolved
            if (fee.portfolio_id, fee.account_id) != (tx.portfolio_id, tx.account_id):
                errors.append(error_detail(
                    "import.linked_fee_other_account",
                    "A linked fee must be on the same portfolio and account as row {row}.", row=parent.row_number,
                ))
            if fee.date != tx.date:
                errors.append(error_detail(
                    "import.linked_fee_other_date",
                    "A linked fee must have the same date as row {row} (or a blank date).", row=parent.row_number,
                ))
            if fee.currency not in ("EUR", tx.currency):
                errors.append(error_detail(
                    "import.linked_fee_wrong_currency",
                    "A linked fee must be in EUR or in its transaction's currency ({currency}).", currency=tx.currency,
                ))
            elif fee.currency != "EUR" and abs(fee.exchange_rate - tx.exchange_rate) > 1e-9:
                errors.append(error_detail(
                    "import.linked_fee_other_rate",
                    "The linked fee's Taux de change differs from row {row}'s: leave it blank, the fee is "
                    "converted at its transaction's rate.", row=parent.row_number,
                ))
            if tx.has_legacy_fees:
                errors.append(error_detail(
                    "import.linked_fee_with_legacy",
                    "Row {row} already uses the Courtage (EUR)/TTF (EUR) columns: don't add 'Frais lié' rows "
                    "too, the fee would be counted twice.", row=parent.row_number,
                ))
        for error in errors:
            fail(r, error)
        if r.status == "error":
            fail(parent, error_detail(
                "import.linked_fee_in_error", "Its linked fee (row {row}) has errors.", row=r.row_number,
            ))
            continue
        r.resolved.linked_to_row = parent.row_number
        parent.resolved.fees.append(ResolvedFee(ticker=r.resolved.ticker, amount=r.resolved.unit_price, currency=r.resolved.currency))

def _flag_file_duplicates(results: list[RowResult]) -> None:
    """Flags every resolved transaction row matching an earlier row of the same file."""
    seen_keys: dict[tuple, int] = {}
    for r in results:
        if r.status != "ok" or r.sens == LINKED_FEE_SENS:
            continue
        key = _dedup_key(r.resolved)
        matched_key = next((k for k in seen_keys if _keys_match(k, key)), None)
        if matched_key is not None:
            r.status = "duplicate"
            r.duplicate_of = DuplicateRef(kind="file", row_number=seen_keys[matched_key])
        else:
            seen_keys[key] = r.row_number


async def _flag_db_duplicates(db: AsyncSession, results: list[RowResult]) -> None:
    """Flags every still-ok transaction row matching a transaction already in the database."""
    for r in results:
        if r.status != "ok" or r.sens == LINKED_FEE_SENS:
            continue
        db_match = await _find_db_duplicate(db, _dedup_key(r.resolved))
        if db_match is not None:
            r.status = "duplicate"
            r.duplicate_of = DuplicateRef(kind="db", transaction_id=db_match)


def _mirror_parent_duplicates(results: list[RowResult]) -> None:
    """A linked fee follows its transaction: flagged as a duplicate along with it, and
    imported (as one of its fee lines) exactly when it is."""
    by_row = {r.row_number: r for r in results}
    for r in results:
        if r.status == "ok" and r.sens == LINKED_FEE_SENS:
            parent = by_row[r.resolved.linked_to_row]
            if parent.status == "duplicate":
                r.status, r.duplicate_of = "duplicate", parent.duplicate_of


def _summarize(results: list[RowResult]) -> ImportSummary:
    return ImportSummary(
        total_rows=len(results),
        ok=sum(1 for r in results if r.status == "ok"),
        errors=sum(1 for r in results if r.status == "error"),
        duplicates=sum(1 for r in results if r.status == "duplicate"),
    )


async def validate_import(db: AsyncSession, raw_rows: list[dict]) -> ValidateResult:
    ref = await load_reference_data(db)
    results = [resolve_row(i, row, ref) for i, row in enumerate(_inherit_from_parent(raw_rows), start=2)]
    _attach_linked_fees(results)
    _flag_file_duplicates(results)
    await _flag_db_duplicates(db, results)
    _mirror_parent_duplicates(results)
    return ValidateResult(rows=results, summary=_summarize(results))


@dataclass
class CommitResult:
    created_ids: list[int]
    # Earliest date imported and a portfolio it touched, for the snapshot recompute (None
    # when nothing was created).
    first_date: Date | None
    portfolio_id: int | None

def _rows_to_import(rows: list[RowResult], include_row_numbers: set[int]) -> list[RowResult]:
    """The transaction rows to create, in chronological order: refuses the whole import when
    an included row is missing or in error. A "Frais lié" row is never a transaction of its
    own: it is imported as one of its parent's fee lines, exactly when that parent is
    included."""
    by_row = {r.row_number: r for r in rows}

    included: list[RowResult] = []
    for row_number in include_row_numbers:
        row = by_row.get(row_number)
        if row is None:
            raise ApiError(422, "import.row_not_found", "Row {row}: not found in the file.", row=row_number)
        if row.status == "error":
            # `errors` is the row's own coded errors: the frontend translates each of them.
            raise ApiError(422, "import.row_invalid", "Row {row}: {errors}", row=row_number, errors=row.errors)
        if row.sens != LINKED_FEE_SENS:
            included.append(row)

    # Chronological order: the running-balance chain is computed incrementally at insertion.
    included.sort(key=lambda r: (r.resolved.portfolio_id, r.resolved.account_id, r.resolved.date, r.row_number))
    return included


async def commit_import(db: AsyncSession, raw_rows: list[dict], include_row_numbers: set[int]) -> CommitResult:
    """Import the selected rows, all or nothing, through create_transaction_core (the same
    path as manual entry). Re-validates the freshly uploaded rows against the current DB state
    rather than trusting the earlier /validate call. Creates the rows without committing:
    the caller commits (or rolls back on an exception)."""
    from app.services.transaction_service import FeeLine, TransactionCreate, create_transaction_core

    result = await validate_import(db, raw_rows)
    included = _rows_to_import(result.rows, include_row_numbers)

    created_ids: list[int] = []
    created_dates: list[Date] = []
    for row in included:
        r = row.resolved
        tx = await create_transaction_core(TransactionCreate(
            portfolio_id=r.portfolio_id, account_id=r.account_id, date=r.date,
            type=r.type, ticker=r.ticker, currency=r.currency, exchange_rate=r.exchange_rate,
            quantity=r.quantity, unit_price=r.unit_price, operation=r.operation,
            fees=[FeeLine(ticker=f.ticker, amount=f.amount) for f in r.fees],
        ), db)
        created_ids.append(tx.id)
        created_dates.append(tx.date)

    if not created_ids:
        return CommitResult(created_ids=[], first_date=None, portfolio_id=None)
    return CommitResult(
        created_ids=created_ids, first_date=min(created_dates),
        portfolio_id=included[0].resolved.portfolio_id,
    )
