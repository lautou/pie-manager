# SPDX-License-Identifier: AGPL-3.0-or-later
"""Daily snapshots record the portfolio's cash (cash_eur)

Revision ID: gg66hh77ii88
Revises: ff55aa66bb77
Create Date: 2026-12-16

Performance (IRR, TWRR) measures the whole portfolio, pools and cash, so each daily snapshot
needs that day's cash. The column starts NULL: the backend fills it on its next startup
(snapshot_service.backfill_snapshot_cash, run by fill_missing_snapshots), by rolling every
wallet back from its current balance. No SQL here can do that: it needs each day's FX rates.
"""
from alembic import op
import sqlalchemy as sa

revision = 'gg66hh77ii88'
down_revision = 'ff55aa66bb77'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("daily_snapshots", sa.Column("cash_eur", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("daily_snapshots", "cash_eur")
