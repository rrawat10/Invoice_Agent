"""Keep existing runs with unknown usage."""

import sqlalchemy as sa

from alembic import op
from ledger.config import config

revision = "0002"
down_revision = "0001"


def upgrade():
    op.add_column(
        "agent_runs", sa.Column("telemetry", sa.JSON(), nullable=True), schema=config().ledger_schema
    )


def downgrade():
    op.drop_column("agent_runs", "telemetry", schema=config().ledger_schema)
