# SPDX-License-Identifier: AGPL-3.0-or-later
from sqlalchemy import ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class PortfolioAccount(Base):
    """Account = Broker × Portfolio association.

    Represents a concrete brokerage account: one broker used within one portfolio. Its cash
    lives in one row per currency in account_cash_balances (issue #186), see cash_service.py.
    """
    __tablename__ = "portfolio_accounts"

    portfolio_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("portfolios.id", ondelete="CASCADE"), primary_key=True
    )
    broker_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("brokers.id", ondelete="CASCADE"), primary_key=True
    )

    portfolio: Mapped["Portfolio"] = relationship(back_populates="account_links")
    broker: Mapped["Broker"] = relationship(back_populates="portfolio_links")
    # Only used to create wallets together with the account; balances are read and moved
    # through cash_service. The database cascades deletes (passive_deletes).
    cash_balances: Mapped[list["AccountCashBalance"]] = relationship(
        cascade="save-update, merge", passive_deletes=True, lazy="raise",
    )
