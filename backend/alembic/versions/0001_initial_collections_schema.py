"""initial collections schema"""

import sqlalchemy as sa

from alembic import op
from ledger.config import config

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    schema = config().ledger_schema
    op.create_table(
        "customers",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("contact", sa.String(length=200), nullable=False),
        sa.Column("source_email", sa.String(length=254), nullable=False),
        sa.Column("suppressed_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
        schema=schema,
    )
    op.create_table(
        "messages",
        sa.Column("id", sa.String(length=128), nullable=False),
        sa.Column("thread_id", sa.String(length=128), nullable=False),
        sa.Column("rfc_id", sa.String(length=400), nullable=True),
        sa.Column("sender", sa.String(length=254), nullable=False),
        sa.Column("recipient", sa.String(length=254), nullable=False),
        sa.Column("direction", sa.String(length=8), nullable=False),
        sa.Column("subject", sa.String(length=500), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attachments", sa.JSON(), nullable=False),
        sa.Column("candidate_ids", sa.JSON(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_messages_received_at"), "messages", ["received_at"], unique=False, schema=schema
    )
    op.create_index(op.f("ix_ledger_messages_rfc_id"), "messages", ["rfc_id"], unique=False, schema=schema)
    op.create_index(
        op.f("ix_ledger_messages_thread_id"), "messages", ["thread_id"], unique=False, schema=schema
    )
    op.create_table(
        "runtime",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("timing", sa.String(length=4), nullable=False),
        sa.Column("seconds_per_day", sa.Integer(), nullable=False),
        sa.Column("grace_days", sa.Integer(), nullable=False),
        sa.Column("playbook", sa.JSON(), nullable=False),
        sa.Column("mailbox", sa.String(length=12), nullable=False),
        sa.Column("sync_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cursor", sa.String(length=30), nullable=True),
        sa.Column("worker_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_table(
        "agent_runs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("message_id", sa.String(length=128), nullable=False),
        sa.Column("state", sa.String(length=12), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("trace_id", sa.String(length=32), nullable=True),
        sa.Column("trace_url", sa.String(length=600), nullable=True),
        sa.ForeignKeyConstraint(
            ["message_id"],
            [f"{schema}.messages.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_agent_runs_message_id"), "agent_runs", ["message_id"], unique=False, schema=schema
    )
    op.create_table(
        "invoices",
        sa.Column("id", sa.String(length=80), nullable=False),
        sa.Column("customer_id", sa.String(length=36), nullable=False),
        sa.Column("invoice_date", sa.Date(), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=False),
        sa.Column("original", sa.BigInteger(), nullable=False),
        sa.Column("balance", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("cycle_started", sa.DateTime(timezone=True), nullable=True),
        sa.Column("grace_seconds", sa.Integer(), nullable=False),
        sa.Column("contact_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("response_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("recipient", sa.String(length=254), nullable=True),
        sa.CheckConstraint("due_date >= invoice_date"),
        sa.CheckConstraint("original > 0 AND balance >= 0 AND balance <= original"),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            [f"{schema}.customers.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_invoices_customer_id"), "invoices", ["customer_id"], unique=False, schema=schema
    )
    op.create_index(
        op.f("ix_ledger_invoices_due_date"), "invoices", ["due_date"], unique=False, schema=schema
    )
    op.create_index(
        op.f("ix_ledger_invoices_recipient"), "invoices", ["recipient"], unique=False, schema=schema
    )
    op.create_table(
        "activity",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("invoice_id", sa.String(length=80), nullable=True),
        sa.Column("run_id", sa.String(length=36), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("actor", sa.String(length=8), nullable=False),
        sa.Column("type", sa.String(length=44), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("before", sa.String(length=24), nullable=True),
        sa.Column("after", sa.String(length=24), nullable=True),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            [f"{schema}.invoices.id"],
        ),
        sa.ForeignKeyConstraint(
            ["run_id"],
            [f"{schema}.agent_runs.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_index(op.f("ix_ledger_activity_at"), "activity", ["at"], unique=False, schema=schema)
    op.create_index(
        op.f("ix_ledger_activity_invoice_id"), "activity", ["invoice_id"], unique=False, schema=schema
    )
    op.create_table(
        "jobs",
        sa.Column("id", sa.String(length=180), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("invoice_id", sa.String(length=80), nullable=True),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("step", sa.Integer(), nullable=True),
        sa.Column("message_id", sa.String(length=128), nullable=True),
        sa.Column("state", sa.String(length=12), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_id", sa.String(length=36), nullable=True),
        sa.Column("failure", sa.String(length=150), nullable=True),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            [f"{schema}.invoices.id"],
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            [f"{schema}.messages.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_index("ix_ledger_due_job", "jobs", ["state", "due_at"], unique=False, schema=schema)
    op.create_index(op.f("ix_ledger_jobs_invoice_id"), "jobs", ["invoice_id"], unique=False, schema=schema)
    op.create_table(
        "message_invoices",
        sa.Column("message_id", sa.String(length=128), nullable=False),
        sa.Column("invoice_id", sa.String(length=80), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            [f"{schema}.invoices.id"],
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            [f"{schema}.messages.id"],
        ),
        sa.PrimaryKeyConstraint("message_id", "invoice_id"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_message_invoices_invoice_id"),
        "message_invoices",
        ["invoice_id"],
        unique=False,
        schema=schema,
    )
    op.create_table(
        "promises",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("invoice_id", sa.String(length=80), nullable=False),
        sa.Column("message_id", sa.String(length=128), nullable=False),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("state", sa.String(length=12), nullable=False),
        sa.Column("inferred", sa.Boolean(), nullable=False),
        sa.CheckConstraint("amount > 0"),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            [f"{schema}.invoices.id"],
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            [f"{schema}.messages.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("invoice_id", "message_id", "due_at"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_promises_invoice_id"), "promises", ["invoice_id"], unique=False, schema=schema
    )
    op.create_table(
        "review_cases",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("invoice_id", sa.String(length=80), nullable=False),
        sa.Column("message_id", sa.String(length=128), nullable=True),
        sa.Column("reason", sa.String(length=24), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=False),
        sa.Column("extracted", sa.JSON(), nullable=False),
        sa.Column("escalated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("action", sa.String(length=24), nullable=True),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            [f"{schema}.invoices.id"],
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            [f"{schema}.messages.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_review_cases_invoice_id"), "review_cases", ["invoice_id"], unique=False, schema=schema
    )
    op.create_index(
        "uq_ledger_open_invoice_case",
        "review_cases",
        ["invoice_id"],
        unique=True,
        schema=schema,
        postgresql_where=sa.text("resolved_at IS NULL"),
    )
    op.create_table(
        "deliveries",
        sa.Column("id", sa.String(length=180), nullable=False),
        sa.Column("rfc_id", sa.String(length=400), nullable=False),
        sa.Column("recipient", sa.String(length=254), nullable=False),
        sa.Column("subject", sa.String(length=500), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("state", sa.String(length=12), nullable=False),
        sa.Column("provider_message_id", sa.String(length=128), nullable=True),
        sa.Column("attempted_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["id"],
            [f"{schema}.jobs.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("provider_message_id"),
        sa.UniqueConstraint("rfc_id"),
        schema=schema,
    )
    op.create_table(
        "payments",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("invoice_id", sa.String(length=80), nullable=False),
        sa.Column("case_id", sa.String(length=36), nullable=False),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["case_id"],
            [f"{schema}.review_cases.id"],
        ),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            [f"{schema}.invoices.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("case_id"),
        schema=schema,
    )
    op.create_index(
        op.f("ix_ledger_payments_invoice_id"), "payments", ["invoice_id"], unique=False, schema=schema
    )
    op.create_table(
        "suppressed_addresses",
        sa.Column("address", sa.String(length=254), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("message_id", sa.String(length=128), nullable=False),
        sa.ForeignKeyConstraint(["message_id"], [f"{schema}.messages.id"]),
        sa.PrimaryKeyConstraint("address"),
        schema=schema,
    )
    op.execute(
        sa.text(f"""
        INSERT INTO {schema}.runtime
            (id, version, enabled, timing, seconds_per_day, grace_days, playbook, mailbox)
        VALUES (1, 1, false, 'real', 30, 2, '[]', 'disconnected')
    """)
    )


def downgrade():
    schema = config().ledger_schema
    op.drop_index(op.f("ix_ledger_payments_invoice_id"), table_name="payments", schema=schema)
    op.drop_table("payments", schema=schema)
    op.drop_table("suppressed_addresses", schema=schema)
    op.drop_table("deliveries", schema=schema)
    op.drop_index(
        "uq_ledger_open_invoice_case",
        table_name="review_cases",
        schema=schema,
        postgresql_where=sa.text("resolved_at IS NULL"),
    )
    op.drop_index(op.f("ix_ledger_review_cases_invoice_id"), table_name="review_cases", schema=schema)
    op.drop_table("review_cases", schema=schema)
    op.drop_index(op.f("ix_ledger_promises_invoice_id"), table_name="promises", schema=schema)
    op.drop_table("promises", schema=schema)
    op.drop_index(op.f("ix_ledger_message_invoices_invoice_id"), table_name="message_invoices", schema=schema)
    op.drop_table("message_invoices", schema=schema)
    op.drop_index(op.f("ix_ledger_jobs_invoice_id"), table_name="jobs", schema=schema)
    op.drop_index("ix_ledger_due_job", table_name="jobs", schema=schema)
    op.drop_table("jobs", schema=schema)
    op.drop_index(op.f("ix_ledger_activity_invoice_id"), table_name="activity", schema=schema)
    op.drop_index(op.f("ix_ledger_activity_at"), table_name="activity", schema=schema)
    op.drop_table("activity", schema=schema)
    op.drop_index(op.f("ix_ledger_invoices_recipient"), table_name="invoices", schema=schema)
    op.drop_index(op.f("ix_ledger_invoices_due_date"), table_name="invoices", schema=schema)
    op.drop_index(op.f("ix_ledger_invoices_customer_id"), table_name="invoices", schema=schema)
    op.drop_table("invoices", schema=schema)
    op.drop_index(op.f("ix_ledger_agent_runs_message_id"), table_name="agent_runs", schema=schema)
    op.drop_table("agent_runs", schema=schema)
    op.drop_table("runtime", schema=schema)
    op.drop_index(op.f("ix_ledger_messages_thread_id"), table_name="messages", schema=schema)
    op.drop_index(op.f("ix_ledger_messages_rfc_id"), table_name="messages", schema=schema)
    op.drop_index(op.f("ix_ledger_messages_received_at"), table_name="messages", schema=schema)
    op.drop_table("messages", schema=schema)
    op.drop_table("customers", schema=schema)
