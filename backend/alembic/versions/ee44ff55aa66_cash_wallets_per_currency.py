# SPDX-License-Identifier: AGPL-3.0-or-later
"""Cash per currency: one wallet per (account, currency) (issue #186)

Revision ID: ee44ff55aa66
Revises: dd33ee44ff55
Create Date: 2026-12-16

- account_cash_balances holds each account's cash, one row per currency, in that currency.
  Every account's existing cash_balance_eur becomes its EUR row: all brokers are EUR-based
  today, so no balance changes value.
- brokers.cash_currencies lists the currencies a broker holds cash in besides its main one.
- transactions.cash_currency records the wallet each row moved. Every row that moved
  cash_balance_eur before this revision moved the EUR wallet: 'EUR', except forex-position
  rows (a XXXEUR=X ticker, not a fee) and share grants, which moved no cash (NULL).
- portfolio_accounts.cash_balance_eur goes; the downgrade rebuilds it from the EUR rows.
"""
from alembic import op
import sqlalchemy as sa

revision = 'ee44ff55aa66'
down_revision = 'dd33ee44ff55'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "account_cash_balances",
        sa.Column("portfolio_id", sa.Integer(), nullable=False),
        sa.Column("broker_id", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(10), nullable=False),
        sa.Column("balance", sa.Float(), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("portfolio_id", "broker_id", "currency"),
        sa.ForeignKeyConstraint(
            ["portfolio_id", "broker_id"],
            ["portfolio_accounts.portfolio_id", "portfolio_accounts.broker_id"],
            ondelete="CASCADE",
        ),
    )
    op.execute(
        "INSERT INTO account_cash_balances (portfolio_id, broker_id, currency, balance) "
        "SELECT portfolio_id, broker_id, 'EUR', COALESCE(cash_balance_eur, 0) FROM portfolio_accounts"
    )
    op.add_column("brokers", sa.Column("cash_currencies", sa.JSON(), nullable=True))
    op.add_column("transactions", sa.Column("cash_currency", sa.String(10), nullable=True))
    op.execute(
        "UPDATE transactions SET cash_currency = 'EUR' "
        "WHERE NOT (ticker LIKE '%EUR=X' AND type <> 'Frais') "
        "AND operation IS DISTINCT FROM 'Attribution'"
    )
    op.drop_column("portfolio_accounts", "cash_balance_eur")


def downgrade() -> None:
    op.add_column(
        "portfolio_accounts",
        sa.Column("cash_balance_eur", sa.Float(), nullable=False, server_default="0"),
    )
    op.execute(
        "UPDATE portfolio_accounts pa SET cash_balance_eur = acb.balance "
        "FROM account_cash_balances acb "
        "WHERE acb.portfolio_id = pa.portfolio_id AND acb.broker_id = pa.broker_id AND acb.currency = 'EUR'"
    )
    op.drop_column("transactions", "cash_currency")
    op.drop_column("brokers", "cash_currencies")
    op.drop_table("account_cash_balances")
