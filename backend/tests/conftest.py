import os
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.engine import make_url

from alembic import command
from ledger.config import config, engine, sessions
from ledger.models import Customer, Invoice, Runtime

STEPS = [
    {
        "step": index,
        "name": label,
        "day": day,
        "subject": label + ": {invoice_no}",
        "body": "Please review the outstanding amount of Rs {amount_inr}, due {due_date}.",
    }
    for index, label, day in [(1, "Reminder", 0), (2, "Follow-up", 3), (3, "Final notice", 7)]
]


@pytest.fixture
def database(monkeypatch):
    url = os.getenv("LEDGER_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set LEDGER_TEST_DATABASE_URL for isolated PostgreSQL tests.")
    assert make_url(url).host in {"localhost", "127.0.0.1", "::1"}
    schema = "ledger_test_" + uuid4().hex[:16]
    for key, value in {
        "DATABASE_URL": url,
        "LEDGER_SCHEMA": schema,
        "LANGFUSE_PUBLIC_KEY": "",
        "LANGFUSE_SECRET_KEY": "",
        "OUTBOUND_EMAIL_ENABLED": "false",
        "ALLOWED_TEST_RECIPIENTS": "review-test@example.com",
        "GMAIL_AGENT_ACCOUNT": "agent-test@example.com",
        "GEMINI_API_KEY": "",
        "GOOGLE_API_KEY": "",
        "LEDGER_API_PASSWORD": "",
    }.items():
        monkeypatch.setenv(key, value)
    config.cache_clear()
    engine.cache_clear()
    sessions.cache_clear()
    command.upgrade(Config(str(Path(__file__).resolve().parents[1] / "alembic.ini")), "head")
    with sessions()() as session, session.begin():
        state = session.get(Runtime, 1)
        state.playbook, state.timing, state.seconds_per_day, state.grace_days = STEPS, "demo", 5, 1
        state.mailbox = "connected"
        customer = Customer(name="Demo supply", contact="Demo AP", source_email="original@example.invalid")
        session.add(customer)
        session.flush()
        session.add_all(
            [
                Invoice(
                    id=f"INV-{index}",
                    customer_id=customer.id,
                    invoice_date=date.today() - timedelta(days=55),
                    due_date=date.today() - timedelta(days=25),
                    original=100_500,
                    balance=100_500,
                )
                for index in (1, 2)
            ]
        )
    try:
        yield
    finally:
        with engine().begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        engine().dispose()
        config.cache_clear()
        engine.cache_clear()
        sessions.cache_clear()
