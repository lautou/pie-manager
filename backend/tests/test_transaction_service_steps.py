# SPDX-License-Identifier: AGPL-3.0-or-later
"""Direct tests for the pure steps of create_transaction_core (no DB)."""
from datetime import date

from app.models import Transaction
from app.services.transaction_service import ExecutionItem, _fractional_execution


def test_fractional_execution_copies_the_order_and_prices_the_execution():
    tx = Transaction(
        id=42, portfolio_id=1, account_id=2, date=date(2026, 1, 5), type="Actif", ticker="AAPL",
        operation="Achat", currency="USD", exchange_rate=0.9, quantity=-1, unit_price=200.0,
        cash_currency="EUR",
    )
    item = ExecutionItem(date=date(2026, 1, 6), quantity=-2, unit_price=150.0, exchange_rate=0.8)

    sibling = _fractional_execution(tx, item)

    assert (sibling.portfolio_id, sibling.account_id, sibling.type, sibling.ticker) == (1, 2, "Actif", "AAPL")
    assert (sibling.operation, sibling.currency, sibling.cash_currency) == ("Achat", "USD", "EUR")
    assert (sibling.date, sibling.quantity, sibling.unit_price, sibling.exchange_rate) == (
        date(2026, 1, 6), -2, 150.0, 0.8,
    )
    assert sibling.unit_price_eur == 150.0 * 0.8
    assert sibling.total_amount == -300.0
    assert sibling.total_amount_eur == -300.0 * 0.8
    assert sibling.fractional_parent_id == 42
    assert sibling.id is None
