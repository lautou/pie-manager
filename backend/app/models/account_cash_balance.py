# SPDX-License-Identifier: AGPL-3.0-or-later
from sqlalchemy import Float, ForeignKeyConstraint, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class AccountCashBalance(Base):
    """One cash wallet of an account (broker × portfolio), in its own currency (issue #186).

    `balance` is in `currency` units, never converted: a USD wallet holds dollars. The EUR
    wallet's balance is what portfolio_accounts.cash_balance_eur used to hold. Which wallets an
    account may hold comes from its broker (Broker.currency plus Broker.cash_currencies); a row
    appears the first time a wallet is moved. See app/services/cash_service.py.
    """
    __tablename__ = "account_cash_balances"
    __table_args__ = (
        ForeignKeyConstraint(
            ["portfolio_id", "broker_id"],
            ["portfolio_accounts.portfolio_id", "portfolio_accounts.broker_id"],
            ondelete="CASCADE",
        ),
    )

    portfolio_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    broker_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    currency: Mapped[str] = mapped_column(String(10), primary_key=True)
    balance: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
