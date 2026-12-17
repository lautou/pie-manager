# SPDX-License-Identifier: AGPL-3.0-or-later
"""Request schemas of the transaction ledger (create, update, linked fee lines, fractional
executions). Kept out of transaction_service so the ledger step modules it imports can use
them without an import cycle; transaction_service imports them and stays the module the
routers import them from."""
from __future__ import annotations

from typing import Optional
from datetime import date as Date

from pydantic import BaseModel, model_validator


class ExecutionItem(BaseModel):
    """One execution of a fractional order (additional executions beyond the first)."""
    date: Date
    quantity: float
    unit_price: float
    exchange_rate: float = 1.0


class FeeLine(BaseModel):
    """One linked fee as the broker shows it: a fee product (its currency is the product's,
    EUR or the transaction's own currency) and the amount in that currency (issue #173)."""
    ticker: str
    amount: float


class TransactionCreate(BaseModel):
    portfolio_id: int
    account_id: int
    date: Date
    type: str
    ticker: str
    currency: str
    exchange_rate: float = 1.0
    quantity: float
    unit_price: float
    balance_currency: Optional[float] = None
    balance_eur: Optional[float] = None
    linked_transaction_id: Optional[int] = None
    # Sub-classification for type='Actif': Achat / Vente / Attribution (free grant)
    operation: Optional[str] = None
    # Linked fee lines, each in its own product's currency (issue #173). Actif only, never
    # on an Attribution. A zero amount is skipped (an empty pre-filled line).
    fees: list[FeeLine] = []
    # Fractional order: additional executions after the first
    additional_executions: list[ExecutionItem] = []

    # Derived fields are auto-computed in validator
    unit_price_eur: Optional[float] = None
    total_amount: Optional[float] = None
    total_amount_eur: Optional[float] = None

    @model_validator(mode="after")
    def compute_derived(self):
        self.unit_price_eur = self.unit_price * self.exchange_rate
        self.total_amount = self.quantity * self.unit_price
        self.total_amount_eur = self.total_amount * self.exchange_rate
        return self


class TransactionUpdate(BaseModel):
    date: Optional[Date] = None
    type: Optional[str] = None
    ticker: Optional[str] = None
    currency: Optional[str] = None
    exchange_rate: Optional[float] = None
    quantity: Optional[float] = None
    unit_price: Optional[float] = None
    balance_currency: Optional[float] = None
    balance_eur: Optional[float] = None
    linked_transaction_id: Optional[int] = None
    # Sub-classification for type='Actif': Achat / Vente / Attribution (free grant)
    operation: Optional[str] = None
    # When provided, the linked fees are synced to this list (unchanged lines are left
    # untouched, see transaction_fees._sync_linked_fees); None leaves them as they are.
    fees: Optional[list[FeeLine]] = None
