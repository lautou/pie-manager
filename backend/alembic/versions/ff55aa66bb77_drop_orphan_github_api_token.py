# SPDX-License-Identifier: AGPL-3.0-or-later
"""Delete the orphan github_api_token setting

Revision ID: ff55aa66bb77
Revises: ee44ff55aa66
Create Date: 2026-12-16

The update check calls the GitHub API without authentication (the repository is public), and
no code has read the `github_api_token` system setting since the first public release. An
install that stored a token there kept a live secret in plain text for nothing: delete it.
The downgrade can't bring a deleted secret back and doesn't need to, since nothing reads it.
"""
from alembic import op

revision = 'ff55aa66bb77'
down_revision = 'ee44ff55aa66'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DELETE FROM system_settings WHERE key = 'github_api_token'")


def downgrade() -> None:
    pass
