# SPDX-License-Identifier: AGPL-3.0-or-later
"""Upgrade PgQueuer's schema from 1.3.2 to 1.5.0

Revision ID: dd33ee44ff55
Revises: cc22dd33ee44
Create Date: 2026-12-16

pgqueuer 1.5.0 refuses to run against the 1.3.2 schema installed by uu44vv55ww66. Every
installation got that schema from the same verbatim `pgq install` DDL, so they all need the
same delta. The statements below are the verbatim output of pgqueuer 1.5.0's
`pgq upgrade --plan` against a fresh 1.3.2 install. After applying them, `pgq verify`
passes and `pgq upgrade --plan` has nothing left to apply.

What changes:
- `pgqueuer.slot` plus a partial unique index on `(entrypoint, slot)`
- `pgqueuer_statistics.created` defaults to `date_trunc('sec', now())`
- `pgqueuer_statistics_unique_count` is rebuilt, after folding duplicate rows

The downgrade restores what 1.3.2 checks for: the new column and index go, and the old
default comes back. The rebuilt statistics index has the same definition as the old one.
"""
from alembic import op
import sqlalchemy as sa

revision = 'dd33ee44ff55'
down_revision = 'cc22dd33ee44'
branch_labels = None
depends_on = None

_UPGRADE_STATEMENTS = [
    "ALTER TABLE pgqueuer ADD COLUMN slot bigint",
    "ALTER TABLE pgqueuer_statistics ALTER COLUMN created SET DEFAULT date_trunc('sec'::text, now())",
    "CREATE UNIQUE INDEX pgqueuer_picked_slot_idx ON pgqueuer USING btree (entrypoint, slot) "
    "WHERE ((status = 'picked'::pgqueuer_status) AND (slot IS NOT NULL))",
    """\
WITH ranked AS (
    SELECT id,
           sum(count) OVER bucket AS total,
           row_number() OVER (bucket ORDER BY id) AS position
    FROM pgqueuer_statistics
    WINDOW bucket AS (PARTITION BY priority, date_trunc('sec'::text, timezone('UTC'::text, created)), status, entrypoint)
), merged AS (
    UPDATE pgqueuer_statistics AS kept SET count = ranked.total
    FROM ranked
    WHERE kept.id = ranked.id AND ranked.position = 1 AND kept.count <> ranked.total
)
DELETE FROM pgqueuer_statistics AS folded
USING ranked
WHERE folded.id = ranked.id AND ranked.position > 1""",
    "DROP INDEX IF EXISTS pgq_rebuild_e34a705f",
    "CREATE UNIQUE INDEX pgq_rebuild_e34a705f ON pgqueuer_statistics USING btree "
    "(priority, date_trunc('sec'::text, timezone('UTC'::text, created)), status, entrypoint)",
    "DROP INDEX IF EXISTS pgqueuer_statistics_unique_count",
    "ALTER INDEX pgq_rebuild_e34a705f RENAME TO pgqueuer_statistics_unique_count",
]

_DOWNGRADE_STATEMENTS = [
    "DROP INDEX IF EXISTS pgqueuer_picked_slot_idx",
    "ALTER TABLE pgqueuer DROP COLUMN IF EXISTS slot",
    "ALTER TABLE pgqueuer_statistics ALTER COLUMN created "
    "SET DEFAULT DATE_TRUNC('sec', NOW() at time zone 'UTC')",
]


def upgrade() -> None:
    for statement in _UPGRADE_STATEMENTS:
        op.execute(sa.text(statement))


def downgrade() -> None:
    for statement in _DOWNGRADE_STATEMENTS:
        op.execute(sa.text(statement))
