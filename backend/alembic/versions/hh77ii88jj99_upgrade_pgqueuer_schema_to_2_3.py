# SPDX-License-Identifier: AGPL-3.0-or-later
"""Upgrade PgQueuer's schema from 1.5.0 to 2.3.1

Revision ID: hh77ii88jj99
Revises: gg66hh77ii88
Create Date: 2026-12-18

pgqueuer 2.3.1 refuses to start against the 1.5.0 schema left by dd33ee44ff55 ("The PgQueuer
schema is missing column 'pgqueuer.cancel_requested'"). Every installation reached that schema
through the same two migrations, so they all need the same delta. The statements below are the
verbatim output of pgqueuer 2.3.1's `pgq upgrade --plan` against a database at gg66hh77ii88.
After applying them, `pgq upgrade --plan` has nothing left to apply.

What changes:
- `pgqueuer.cancel_requested` (nullable timestamp)
- `pgqueuer_ep_prio_id_idx` is rebuilt as a partial index on queued jobs, with `execute_after`
- `pgqueuer_picked_heartbeat_idx` and `pgqueuer_statistics_created` are new

The index builds lock `pgqueuer`/`pgqueuer_statistics` against writes while they run. Both
tables stay small here (finished jobs are cleaned up), so the lock lasts a moment at startup.

The downgrade restores what 1.5.0 checks for: the new column and indexes go, and
`pgqueuer_ep_prio_id_idx` gets its original definition back.
"""
from alembic import op
import sqlalchemy as sa

revision = 'hh77ii88jj99'
down_revision = 'gg66hh77ii88'
branch_labels = None
depends_on = None

_UPGRADE_STATEMENTS = [
    "ALTER TABLE pgqueuer ADD COLUMN cancel_requested timestamp with time zone",
    "DROP INDEX IF EXISTS pgq_rebuild_69a1d652",
    "CREATE INDEX pgq_rebuild_69a1d652 ON pgqueuer USING btree "
    "(entrypoint, priority DESC, execute_after, id) WHERE (status = 'queued'::pgqueuer_status)",
    "DROP INDEX IF EXISTS pgqueuer_ep_prio_id_idx",
    "ALTER INDEX pgq_rebuild_69a1d652 RENAME TO pgqueuer_ep_prio_id_idx",
    "CREATE INDEX pgqueuer_picked_heartbeat_idx ON pgqueuer USING btree (heartbeat) "
    "WHERE (status = 'picked'::pgqueuer_status)",
    "CREATE INDEX pgqueuer_statistics_created ON pgqueuer_statistics USING btree (created)",
]

_DOWNGRADE_STATEMENTS = [
    "DROP INDEX IF EXISTS pgqueuer_statistics_created",
    "DROP INDEX IF EXISTS pgqueuer_picked_heartbeat_idx",
    "DROP INDEX IF EXISTS pgqueuer_ep_prio_id_idx",
    "CREATE INDEX pgqueuer_ep_prio_id_idx ON pgqueuer (entrypoint, priority DESC, id ASC) "
    "WHERE status = 'queued'",
    "ALTER TABLE pgqueuer DROP COLUMN IF EXISTS cancel_requested",
]


def upgrade() -> None:
    for statement in _UPGRADE_STATEMENTS:
        op.execute(sa.text(statement))


def downgrade() -> None:
    for statement in _DOWNGRADE_STATEMENTS:
        op.execute(sa.text(statement))
