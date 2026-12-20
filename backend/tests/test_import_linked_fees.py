# SPDX-License-Identifier: AGPL-3.0-or-later
"""Issue #173: "Frais lié" import rows — one row per fee under its transaction, amount and
currency exactly as on the broker statement — resolved and attached without the database
(_inherit_from_parent + resolve_row + _attach_linked_fees)."""
from datetime import date

import pytest

from app.models import Broker, Portfolio, Product
from app.services import import_service as svc
from app.services import import_workbook


@pytest.fixture
def ref():
    def group(brokers):
        out = {}
        for b in brokers:
            out.setdefault(b.name, []).append(b)
        return out
    portfolio = Portfolio(id=1, name="Portfolio1")
    brokers = [Broker(id=1, name="Degiro", currency="EUR"), Broker(id=2, name="MS", currency="EUR")]
    products = [
        Product(ticker="EXA3.DE", name="ETF", category="Actif", instrument_type="ETF", currency="EUR"),
        Product(ticker="AAPL", name="Apple", category="Actif", instrument_type="Action", currency="USD"),
        Product(ticker="LIQUIDITE.EURO", name="Cash", category="Actif", instrument_type="Cash", currency="EUR"),
        Product(ticker="FRAIS.COURTAGE.EUR", name="Courtage", category="Frais", fee_type="Courtage", currency="EUR"),
        Product(ticker="FRAIS.COURTAGE.USD", name="Courtage USD", category="Frais", fee_type="Courtage", currency="USD"),
        Product(ticker="FRAIS.BOURSE.USD", name="SEC fee", category="Frais", fee_type="Bourse", currency="USD"),
        Product(ticker="FRAIS.TAXE.GBP", name="Stamp", category="Frais", fee_type="Impôts", currency="GBP"),
    ]
    return svc.ReferenceData(
        portfolios_by_name={portfolio.name: portfolio}, brokers_by_name=group(brokers),
        portfolio_account_pairs={(1, 1), (1, 2)}, products_by_ticker={p.ticker: p for p in products},
    )


def _tx(**o):
    row = {"Portefeuille": "Portfolio1", "Compte": "MS", "Sens": "Vente", "Ticker": "AAPL",
           "Date": date(2026, 3, 2), "Quantité": 10, "Prix unitaire": 120.0, "Devise": "USD",
           "Taux de change": 0.9}
    row.update(o)
    return row


def _fee(ticker="FRAIS.COURTAGE.USD", amount=5.0, devise="USD", **o):
    """A "Frais lié" row as a user types it: Portefeuille, Compte, Date and rate left blank."""
    row = {"Sens": "Frais lié", "Ticker": ticker, "Quantité": 1, "Prix unitaire": amount, "Devise": devise}
    row.update(o)
    return row


def _run(ref, rows):
    results = [svc.resolve_row(i, r, ref) for i, r in enumerate(svc._inherit_from_parent(rows), start=2)]
    svc._attach_linked_fees(results)
    return results


def test_fee_rows_attach_to_the_transaction_above_with_their_own_currency(ref):
    tx, f1, f2 = _run(ref, [_tx(), _fee(), _fee("FRAIS.BOURSE.USD", 0.03)])
    assert [r.status for r in (tx, f1, f2)] == ["ok", "ok", "ok"], [r.errors for r in (tx, f1, f2)]
    assert [(f.ticker, f.amount, f.currency) for f in tx.resolved.fees] == [
        ("FRAIS.COURTAGE.USD", 5.0, "USD"), ("FRAIS.BOURSE.USD", 0.03, "USD")]
    assert f1.resolved.linked_to_row == f2.resolved.linked_to_row == 2
    assert not tx.resolved.has_legacy_fees


def test_a_eur_fee_on_a_usd_transaction_is_allowed(ref):
    tx, fee = _run(ref, [_tx(), _fee("FRAIS.COURTAGE.EUR", 2.0, "EUR", **{"Taux de change": 1.0})])
    assert fee.status == "ok", fee.errors
    assert [(f.ticker, f.currency) for f in tx.resolved.fees] == [("FRAIS.COURTAGE.EUR", "EUR")]


def test_inheritance_does_not_modify_the_uploaded_rows(ref):
    rows = [_tx(), _fee()]
    svc._inherit_from_parent(rows)
    assert "Date" not in rows[1]


@pytest.mark.parametrize("rows, fee_error", [
    ([_fee()], "import.linked_fee_orphan"),
    ([_tx(Sens="Revenu", Quantité=1, **{"Prix unitaire": 2.0}), _fee()], "import.linked_fee_orphan"),
    ([_tx(), _fee("FRAIS.TAXE.GBP", 1.0, "GBP", **{"Taux de change": 1.1})], "import.linked_fee_wrong_currency"),
    ([_tx(), _fee(**{"Taux de change": 0.85})], "import.linked_fee_other_rate"),
    ([_tx(), _fee(Date=date(2026, 3, 3))], "import.linked_fee_other_date"),
    ([_tx(), _fee(Compte="Degiro")], "import.linked_fee_other_account"),
    ([_tx(**{"Courtage (EUR)": 2.0}), _fee()], "import.linked_fee_with_legacy"),
])
def test_invalid_fee_rows_are_rejected(ref, rows, fee_error):
    results = _run(ref, rows)
    fee = results[-1]
    assert fee.status == "error" and fee.resolved is None
    assert fee_error in [e["code"] for e in fee.errors], fee.errors


def test_a_rejected_fee_also_rejects_its_transaction(ref):
    """Importing the transaction without one of its fees would silently drop the fee."""
    tx, fee = _run(ref, [_tx(), _fee("FRAIS.NOPE")])
    assert fee.status == "error"
    assert tx.status == "error" and tx.resolved is None
    assert {"code": "import.linked_fee_in_error", "message": "Its linked fee (row 3) has errors.",
            "params": {"row": 3}} in tx.errors


def test_fees_under_a_rejected_transaction_are_rejected(ref):
    tx, f1, f2 = _run(ref, [_tx(Ticker="NOPE"), _fee(), _fee()])
    assert [r.status for r in (tx, f1, f2)] == ["error", "error", "error"]
    assert {"code": "import.linked_fee_parent_error", "message": "The transaction on row 2 has errors.",
            "params": {"row": 2}} in f1.errors


def test_template_skips_linked_fee_examples_when_no_fee_product_exists(ref):
    ref.products_by_ticker = {t: p for t, p in ref.products_by_ticker.items() if p.category != "Frais"}
    rows = import_workbook._build_example_rows(ref)
    assert rows and all(r["Sens"] != svc.LINKED_FEE_SENS for r in rows)
