import os
from base64 import urlsafe_b64encode
from email.message import EmailMessage
from pathlib import Path

import pytest
from pydantic import ValidationError

from ledger.config import Config
from ledger.dataset import BASELINE_AMOUNT, read_assignment, read_samples
from ledger.gmail import parse_mail, provider_authenticated
from ledger.observability import redact
from ledger.policy import Decision


def test_mail_preserves_safe_body_and_reply_metadata():
    message = EmailMessage()
    message["From"] = "Test Account <test@example.com>"
    message["Subject"] = "Re: INV-1"
    message["In-Reply-To"] = "<prior@example.com>"
    message.set_content(
        '<p>Customer reply</p><script>secret</script><img src="https://example.com">', subtype="html"
    )
    message.add_attachment(b"ex", maintype="application", subtype="pdf", filename="payment.pdf")
    parsed = parse_mail(
        {
            "id": "message-id",
            "threadId": "thread",
            "internalDate": "1789562400000",
            "raw": urlsafe_b64encode(message.as_bytes()).decode(),
        }
    )
    assert parsed.body == "Customer reply"
    assert parsed.sender == "test@example.com"
    assert parsed.references == ("<prior@example.com>",)
    assert parsed.attachments == [{"name": "payment.pdf", "contentType": "application/pdf"}]


def test_gmail_auth_checks_first_receiving_header():
    good = {"name": "Authentication-Results", "value": "mx.google.com; dmarc=pass header.from=example.com"}
    bad = {"name": "Authentication-Results", "value": "mx.google.com; dmarc=fail header.from=example.com"}
    assert provider_authenticated([good], "test@example.com")
    assert not provider_authenticated([bad, good], "test@example.com")
    assert not provider_authenticated([good], "test@example.net")


def test_dsn_encoding_tls_and_telemetry_privacy():
    cfg = Config(database_url="postgresql://test:p%25a%24ss@sample.pooler.supabase.com:5432/postgres")
    assert cfg.database_dsn.password == "p%a$ss"
    assert cfg.database_dsn.query["sslmode"] == "verify-full"
    assert redact(data={"email": "secret@example.invalid", "paid": False, "attempts": 2}) == {
        "email": "[redacted]",
        "paid": False,
        "attempts": 2,
    }


def test_model_key_prefers_gemini_binding_and_accepts_legacy_google_name(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-preferred")
    monkeypatch.setenv("GOOGLE_API_KEY", "test-legacy")
    assert Config(_env_file=None).model_api_key.get_secret_value() == "test-preferred"
    monkeypatch.setenv("GEMINI_API_KEY", "")
    assert Config(_env_file=None).model_api_key.get_secret_value() == "test-legacy"


@pytest.mark.parametrize("kind, amount", [("mark_paid", None), ("payment_claim", -100)])
def test_agent_cannot_propose_paid_or_nonpositive_amount(kind, amount):
    with pytest.raises(ValidationError):
        Decision.model_validate(
            {
                "proposals": [
                    {
                        "invoice_ids": ["INV-1"],
                        "kind": kind,
                        "evidence": "Unverified",
                        "rationale": "Claim",
                        "claimed_amount": amount,
                    }
                ]
            }
        )


def test_assignment_baseline_if_available():
    path = os.getenv("LEDGER_ASSIGNMENT_TEST_DIR")
    if not path:
        pytest.skip("Set LEDGER_ASSIGNMENT_TEST_DIR to validate the private fixtures.")
    rows, steps = read_assignment(Path(path))
    samples = read_samples(Path(path))
    assert len(rows) == 43 and len({row.name for row in rows}) == 20
    assert sum(row.amount for row in rows) == BASELINE_AMOUNT
    assert len(samples) == 41 and [step["day"] for step in steps] == [0, 3, 7]
    assert {reference for sample in samples for reference in sample.invoice_ids} <= {row.id for row in rows}


def test_send_records_provider_message_id_without_resending():
    from unittest.mock import MagicMock

    from ledger.gmail import Gmail

    gmail = Gmail.__new__(Gmail)
    gmail.address = "agent@example.com"
    gmail.users = MagicMock()
    messages = gmail.users.messages.return_value
    messages.send.return_value.execute.return_value = {"id": "sent-id", "threadId": "thread"}
    messages.get.return_value.execute.return_value = {
        "payload": {"headers": [{"name": "Message-Id", "value": "<actual@example.com>"}]}
    }
    receipt = gmail.send("buyer@example.com", "Test", "Body", "<requested@example.invalid>")
    assert receipt["rfc_id"] == "<actual@example.com>"
    messages.send.return_value.execute.assert_called_once_with(num_retries=0)
    assert messages.get.call_args.kwargs["id"] == "sent-id"


def test_gmail_cursor_dedupes_ids_and_reads_only_authenticated_sender_data():
    from unittest.mock import MagicMock

    from ledger.gmail import Gmail

    gmail = Gmail.__new__(Gmail)
    gmail.address = "agent@example.com"
    gmail.users = MagicMock()
    gmail.users.getProfile.return_value.execute.return_value = {
        "emailAddress": "agent@example.com",
        "historyId": "109",
    }
    gmail.users.history.return_value.list.return_value.execute.return_value = {
        "history": [
            {"messagesAdded": [{"message": {"id": "a"}}, {"message": {"id": "a"}}, {"message": {"id": "b"}}]}
        ],
    }

    def metadata(**fields):
        response = MagicMock()
        response.execute.return_value = {
            "labelIds": ["INBOX"],
            "payload": {
                "headers": [
                    {
                        "name": "From",
                        "value": "customer@example.com" if fields["id"] == "a" else "unrelated@example.net",
                    },
                    {
                        "name": "Authentication-Results",
                        "value": "mx.google.com; dmarc=pass header.from=example.com",
                    },
                ]
            },
        }
        return response

    gmail.users.messages.return_value.get.side_effect = metadata
    gmail.get_raw = MagicMock(return_value=MagicMock(sender="customer@example.com"))
    cursor, messages = gmail.inbound("100", None, {"customer@example.com"})
    assert cursor == "109" and len(messages) == 1
    gmail.get_raw.assert_called_once_with("a")
    assert gmail.users.messages.return_value.get.call_count == 2


def test_history_cursor_uses_final_page_and_verifies_the_account_once():
    from unittest.mock import MagicMock

    from ledger.gmail import Gmail

    mail = Gmail.__new__(Gmail)
    mail.address = "agent@example.invalid"
    mail._verified = False
    mail.users = MagicMock()
    mail.users.getProfile.return_value.execute.return_value = {
        "emailAddress": mail.address,
        "historyId": "105",
    }
    mail.users.history.return_value.list.return_value.execute.side_effect = [
        {"nextPageToken": "p2", "historyId": "105"},
        {"historyId": "107"},
        {"historyId": "107"},
    ]
    senders = {"authorized@example.invalid"}
    assert mail.inbound("100", None, senders) == ("107", [])
    assert mail.inbound("107", None, senders) == ("107", [])
    assert mail.users.getProfile.call_count == 1
    assert mail.users.history.return_value.list.call_count == 3
