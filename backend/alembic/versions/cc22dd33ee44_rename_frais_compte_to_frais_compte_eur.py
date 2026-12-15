# SPDX-License-Identifier: AGPL-3.0-or-later
"""Rename fee product FRAIS.COMPTE to FRAIS.COMPTE.EUR

Revision ID: cc22dd33ee44
Revises: bb11cc22dd33
Create Date: 2026-12-15

Every other fee ticker ends with its currency (FRAIS.COURTAGE.EUR, FRAIS.TAXE.USD...).
FRAIS.COMPTE, an EUR account-keeping fee, was the exception. Now that a fee line's
currency comes from its product (issue #173), the ticker states it too.

The ticker is the products primary key, so the rename copies the product under its new
ticker, repoints every reference (transactions, prices, pools, ETF data, and the broker
JSON lists allowed_tickers/default_fee_tickers), then deletes the old row. It does
nothing on an install that has no FRAIS.COMPTE, or already has FRAIS.COMPTE.EUR.
"""
from alembic import op
import sqlalchemy as sa


revision = 'cc22dd33ee44'
down_revision = 'bb11cc22dd33'
branch_labels = None
depends_on = None

OLD = 'FRAIS.COMPTE'
NEW = 'FRAIS.COMPTE.EUR'

# Tables whose column holds a products.ticker foreign key.
_TICKER_REFERENCES = [
    ('transactions', 'ticker'),
    ('asset_prices', 'ticker'),
    ('pool_products', 'ticker'),
    ('etf_holdings', 'parent_ticker'),
    ('etf_sector_weightings', 'parent_ticker'),
]
# Broker JSON lists of tickers.
_BROKER_TICKER_LISTS = ['allowed_tickers', 'default_fee_tickers']


def _rename_product(old: str, new: str) -> None:
    conn = op.get_bind()
    exists = lambda ticker: conn.execute(  # noqa: E731
        sa.text("SELECT 1 FROM products WHERE ticker = :t"), {"t": ticker}
    ).first() is not None
    if not exists(old) or exists(new):
        return

    other_columns = [c['name'] for c in sa.inspect(conn).get_columns('products') if c['name'] != 'ticker']
    cols = ', '.join(other_columns)
    conn.execute(
        sa.text(f"INSERT INTO products (ticker, {cols}) SELECT :new, {cols} FROM products WHERE ticker = :old"),
        {"new": new, "old": old},
    )
    for table, column in _TICKER_REFERENCES:
        conn.execute(sa.text(f"UPDATE {table} SET {column} = :new WHERE {column} = :old"), {"new": new, "old": old})

    brokers = sa.table('brokers', sa.column('id', sa.Integer), *(sa.column(c, sa.JSON) for c in _BROKER_TICKER_LISTS))
    for row in conn.execute(sa.select(brokers)).mappings().all():
        changes = {
            c: [new if t == old else t for t in row[c]]
            for c in _BROKER_TICKER_LISTS
            if row[c] and old in row[c]
        }
        if changes:
            conn.execute(brokers.update().where(brokers.c.id == row['id']).values(**changes))

    conn.execute(sa.text("DELETE FROM products WHERE ticker = :old"), {"old": old})


def upgrade() -> None:
    _rename_product(OLD, NEW)


def downgrade() -> None:
    _rename_product(NEW, OLD)
