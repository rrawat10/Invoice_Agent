"""Persist the demo calendar on its isolated runtime."""

import sqlalchemy as sa

from alembic import op
from ledger.config import config

revision = "0003"
down_revision = "0002"


def upgrade():
    op.add_column("runtime", sa.Column("scenario", sa.JSON(), nullable=True), schema=config().ledger_schema)


def downgrade():
    op.drop_column("runtime", "scenario", schema=config().ledger_schema)
