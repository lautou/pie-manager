# SPDX-License-Identifier: AGPL-3.0-or-later
"""Add brokers.default_fee_tickers (issue #173)

Revision ID: bb11cc22dd33
Revises: aa00bb11cc22
Create Date: 2026-12-15

Ordered list of fee product tickers pre-filled as linked fee lines when a trade is entered
on this broker (e.g. FRAIS.COURTAGE.USD + FRAIS.BOURSE.USD for a US stock-plan broker).
NULL means no setting: the transaction form keeps its default behaviour (estimated EUR
commission, plus TTF on a French share purchase). Purely additive, no data change.
"""
from alembic import op
import sqlalchemy as sa


revision = 'bb11cc22dd33'
down_revision = 'aa00bb11cc22'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('brokers', sa.Column('default_fee_tickers', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('brokers', 'default_fee_tickers')
