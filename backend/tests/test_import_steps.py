# SPDX-License-Identifier: AGPL-3.0-or-later
"""Direct tests for the pure steps of the bulk import (no DB, no HTTP): duplicate flagging,
the summary, the selection of rows to commit, and the template's example-row builder."""
from datetime import date

import pytest

from app.core.errors import ApiError, error_detail
from app.models import Broker, Portfolio, Product
from app.services import import_service as svc
from app.services.import_rows import DuplicateRef, ReferenceData, ResolvedTransaction, RowResult
from app.services.import_rules import LINKED_FEE_SENS
from app.services.import_workbook import _ExampleRows


def _resolved(**overrides) -> ResolvedTransaction:
    fields = dict(
        portfolio_id=1, account_id=1, portfolio_name="P", account_name="B", date=date(2026, 1, 5),
        type="Actif", operation="Achat", ticker="ETF", currency="EUR", exchange_rate=1.0,
        quantity=-10.0, unit_price=45.2,
    )
    fields.update(overrides)
    return ResolvedTransaction(**fields)


def _row(row_number, status="ok", sens="Achat", **resolved) -> RowResult:
    return RowResult(row_number=row_number, status=status, sens=sens,
                     resolved=_resolved(**resolved) if status != "error" else None)


def test_flag_file_duplicates_points_at_the_first_matching_row():
    rows = [_row(2), _row(3, unit_price=45.201), _row(4, unit_price=46.0)]
    svc._flag_file_duplicates(rows)
    assert [r.status for r in rows] == ["ok", "duplicate", "ok"]
    assert rows[1].duplicate_of == DuplicateRef(kind="file", row_number=2)


def test_flag_file_duplicates_skips_errors_and_linked_fees():
    rows = [_row(2, status="error"), _row(3, sens=LINKED_FEE_SENS), _row(4, sens=LINKED_FEE_SENS)]
    svc._flag_file_duplicates(rows)
    assert [r.status for r in rows] == ["error", "ok", "ok"]


def test_mirror_parent_duplicates_flags_the_fee_of_a_duplicate_transaction():
    parent = _row(2, status="duplicate")
    parent.duplicate_of = DuplicateRef(kind="db", transaction_id=7)
    fee = _row(3, sens=LINKED_FEE_SENS, linked_to_row=2)
    other_fee = _row(5, sens=LINKED_FEE_SENS, linked_to_row=4)
    svc._mirror_parent_duplicates([parent, fee, _row(4), other_fee])
    assert (fee.status, fee.duplicate_of) == ("duplicate", parent.duplicate_of)
    assert other_fee.status == "ok"


def test_summarize_counts_each_status():
    summary = svc._summarize([_row(2), _row(3, status="error"), _row(4, status="duplicate"), _row(5)])
    assert (summary.total_rows, summary.ok, summary.errors, summary.duplicates) == (4, 2, 1, 1)


def test_rows_to_import_sorts_chronologically_and_leaves_linked_fees_out():
    late = _row(2, date=date(2026, 3, 1))
    early = _row(3, date=date(2026, 1, 1))
    fee = _row(4, sens=LINKED_FEE_SENS)
    assert svc._rows_to_import([late, early, fee], {2, 3, 4}) == [early, late]


def test_rows_to_import_refuses_a_missing_row():
    with pytest.raises(ApiError) as exc:
        svc._rows_to_import([], {2})
    assert exc.value.status_code == 422 and exc.value.detail["code"] == "import.row_not_found"


def test_rows_to_import_refuses_an_invalid_row_with_its_coded_errors():
    """The row's own errors travel as coded details (the frontend translates each one), with
    their English messages joined into the fallback message."""
    errors = [error_detail("import.missing_date", "Missing date."), error_detail("import.price_negative", "Unit price cannot be negative.")]
    with pytest.raises(ApiError) as exc:
        svc._rows_to_import([RowResult(row_number=2, status="error", sens="Achat", errors=errors)], {2})
    assert exc.value.status_code == 422
    assert exc.value.detail == {
        "code": "import.row_invalid", "message": "Row 2: Missing date.; Unit price cannot be negative.",
        "params": {"row": 2, "errors": errors},
    }


def _examples(products) -> _ExampleRows:
    portfolio, broker = Portfolio(id=1, name="P"), Broker(id=1, name="B", currency="EUR")
    ref = ReferenceData(
        portfolios_by_name={"P": portfolio}, brokers_by_name={"B": [broker]},
        portfolio_account_pairs={(1, 1)}, products_by_ticker={p.ticker: p for p in products},
    )
    return _ExampleRows(ref, portfolio, broker)


def test_example_linked_fee_falls_back_to_an_eur_fee_product():
    ex = _examples([Product(ticker="FRAIS.COURTAGE.EUR", name="C", category="Frais", currency="EUR")])
    ex.add_linked_fee(3.0, "USD")
    assert ex.rows == [{
        "Portefeuille": "P", "Compte": "B", "Sens": LINKED_FEE_SENS, "Ticker": "FRAIS.COURTAGE.EUR",
        "Date": None, "Quantité": 1, "Prix unitaire": 3.0, "Devise": "EUR", "Taux de change": 1.0,
    }]


def test_example_linked_fee_in_the_transaction_currency_leaves_the_rate_blank():
    ex = _examples([Product(ticker="FRAIS.COURTAGE.USD", name="C", category="Frais", currency="USD")])
    ex.add_linked_fee(3.0, "USD")
    assert (ex.rows[0]["Devise"], ex.rows[0]["Taux de change"]) == ("USD", None)


def test_example_row_defaults_to_the_product_currency_dated_today():
    etf = Product(ticker="ETF", name="E", category="Actif", instrument_type="ETF", currency="EUR")
    ex = _examples([etf])
    ex.add("Achat", etf, 10, 45.2)
    assert ex.rows[0]["Devise"] == "EUR" and ex.rows[0]["Date"] == ex.today == date.today()
