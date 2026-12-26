"""Separate Gmail arrival from intake and model start."""

import sqlalchemy as sa

from alembic import op
from ledger.config import config

revision = "0004"
down_revision = "0003"


def upgrade():
    op.add_column(
        "messages",
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=True),
        schema=config().ledger_schema,
    )


def downgrade():
    op.drop_column("messages", "ingested_at", schema=config().ledger_schema)
