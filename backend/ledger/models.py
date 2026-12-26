from datetime import UTC, date, datetime
from typing import ClassVar
from uuid import uuid4

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def now() -> datetime:
    return datetime.now(UTC)


def uid() -> str:
    return str(uuid4())


class Base(DeclarativeBase):
    metadata = MetaData(schema="ledger")
    type_annotation_map = {datetime: DateTime(timezone=True)}


class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    contact: Mapped[str] = mapped_column(String(200))
    source_email: Mapped[str] = mapped_column(String(254))
    suppressed_at: Mapped[datetime | None]


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        CheckConstraint("original > 0 AND balance >= 0 AND balance <= original"),
        CheckConstraint("due_date >= invoice_date"),
    )
    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id"), index=True)
    customer: Mapped[Customer] = relationship(lazy="joined", innerjoin=True)
    invoice_date: Mapped[date] = mapped_column(Date)
    due_date: Mapped[date] = mapped_column(Date, index=True)
    original: Mapped[int] = mapped_column(BigInteger)
    balance: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(24), default="pending")
    version: Mapped[int] = mapped_column(default=1)
    generation: Mapped[int] = mapped_column(default=0)
    cycle_started: Mapped[datetime | None]
    grace_seconds: Mapped[int] = mapped_column(default=172800)
    contact_at: Mapped[datetime | None]
    response_at: Mapped[datetime | None]
    recipient: Mapped[str | None] = mapped_column(String(254), index=True)


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    thread_id: Mapped[str] = mapped_column(String(128), index=True)
    rfc_id: Mapped[str | None] = mapped_column(String(400), index=True)
    sender: Mapped[str] = mapped_column(String(254))
    recipient: Mapped[str] = mapped_column(String(254), default="")
    direction: Mapped[str] = mapped_column(String(8))
    subject: Mapped[str] = mapped_column(String(500))
    body: Mapped[str] = mapped_column(Text)
    ingested_at: Mapped[datetime | None] = mapped_column(nullable=True)
    received_at: Mapped[datetime] = mapped_column(index=True)
    attachments: Mapped[list] = mapped_column(JSON, default=list)
    candidate_ids: Mapped[list] = mapped_column(JSON, default=list)


class Association(Base):
    __tablename__ = "message_invoices"
    message_id: Mapped[str] = mapped_column(ForeignKey("messages.id"), primary_key=True)
    invoice_id: Mapped[str] = mapped_column(ForeignKey("invoices.id"), primary_key=True, index=True)


class Promise(Base):
    __tablename__ = "promises"
    __table_args__ = (CheckConstraint("amount > 0"), UniqueConstraint("invoice_id", "message_id", "due_at"))
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    invoice_id: Mapped[str] = mapped_column(ForeignKey("invoices.id"), index=True)
    message_id: Mapped[str] = mapped_column(ForeignKey("messages.id"))
    amount: Mapped[int] = mapped_column(BigInteger)
    due_at: Mapped[datetime]
    state: Mapped[str] = mapped_column(String(12), default="active")
    inferred: Mapped[bool] = mapped_column(default=False)


class Case(Base):
    __tablename__ = "review_cases"
    __table_args__ = (
        Index(
            "uq_ledger_open_invoice_case",
            "invoice_id",
            unique=True,
            postgresql_where=text("resolved_at IS NULL"),
        ),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    invoice_id: Mapped[str] = mapped_column(ForeignKey("invoices.id"), index=True)
    message_id: Mapped[str | None] = mapped_column(ForeignKey("messages.id"))
    reason: Mapped[str] = mapped_column(String(24))
    rationale: Mapped[str] = mapped_column(Text)
    extracted: Mapped[list] = mapped_column(JSON, default=list)
    escalated_at: Mapped[datetime] = mapped_column(default=now)
    resolved_at: Mapped[datetime | None]
    action: Mapped[str | None] = mapped_column(String(24))
    note: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(default=1)


class Payment(Base):
    __tablename__ = "payments"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    invoice_id: Mapped[str] = mapped_column(ForeignKey("invoices.id"), index=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("review_cases.id"), unique=True)
    amount: Mapped[int] = mapped_column(BigInteger)
    verified_at: Mapped[datetime]


class Job(Base):
    reply_scope: ClassVar[list[str] | None] = None
    __tablename__ = "jobs"
    __table_args__ = (Index("ix_ledger_due_job", "state", "due_at"),)
    id: Mapped[str] = mapped_column(String(180), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16))
    invoice_id: Mapped[str | None] = mapped_column(ForeignKey("invoices.id"), index=True)
    generation: Mapped[int] = mapped_column(default=0)
    due_at: Mapped[datetime]
    step: Mapped[int | None]
    message_id: Mapped[str | None] = mapped_column(ForeignKey("messages.id"))
    state: Mapped[str] = mapped_column(String(12), default="pending")
    attempts: Mapped[int] = mapped_column(default=0)
    lease_until: Mapped[datetime | None]
    lease_id: Mapped[str | None] = mapped_column(String(36))
    failure: Mapped[str | None] = mapped_column(String(150))


class Delivery(Base):
    __tablename__ = "deliveries"
    id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), primary_key=True)
    rfc_id: Mapped[str] = mapped_column(String(400), unique=True)
    recipient: Mapped[str] = mapped_column(String(254))
    subject: Mapped[str] = mapped_column(String(500))
    body: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(String(12))
    provider_message_id: Mapped[str | None] = mapped_column(String(128), unique=True)
    attempted_at: Mapped[datetime]


class Run(Base):
    __tablename__ = "agent_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    message_id: Mapped[str] = mapped_column(ForeignKey("messages.id"), index=True)
    state: Mapped[str] = mapped_column(String(12))
    started_at: Mapped[datetime] = mapped_column(default=now)
    finished_at: Mapped[datetime | None]
    trace_id: Mapped[str | None] = mapped_column(String(32))
    trace_url: Mapped[str | None] = mapped_column(String(600))
    telemetry: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class Event(Base):
    __tablename__ = "activity"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    invoice_id: Mapped[str | None] = mapped_column(ForeignKey("invoices.id"), index=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("agent_runs.id"))
    at: Mapped[datetime] = mapped_column(default=now, index=True)
    actor: Mapped[str] = mapped_column(String(8))
    type: Mapped[str] = mapped_column(String(44))
    description: Mapped[str] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(Text)
    before: Mapped[str | None] = mapped_column(String(24))
    after: Mapped[str | None] = mapped_column(String(24))


class Suppression(Base):
    __tablename__ = "suppressed_addresses"
    address: Mapped[str] = mapped_column(String(254), primary_key=True)
    at: Mapped[datetime]
    message_id: Mapped[str] = mapped_column(ForeignKey("messages.id"))


class Runtime(Base):
    __tablename__ = "runtime"
    id: Mapped[int] = mapped_column(primary_key=True, default=1)
    version: Mapped[int] = mapped_column(default=1)
    enabled: Mapped[bool] = mapped_column(default=False)
    timing: Mapped[str] = mapped_column(String(4), default="real")
    seconds_per_day: Mapped[int] = mapped_column(default=30)
    grace_days: Mapped[int] = mapped_column(default=2)
    playbook: Mapped[list] = mapped_column(JSON, default=list)
    mailbox: Mapped[str] = mapped_column(String(12), default="disconnected")
    sync_at: Mapped[datetime | None]
    cursor: Mapped[str | None] = mapped_column(String(30))
    scenario: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    worker_at: Mapped[datetime | None]
